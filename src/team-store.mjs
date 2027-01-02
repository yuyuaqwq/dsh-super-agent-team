import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { exec, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TeamError } from './team-errors.mjs'
import { buildTeamTemplateApplyPlan } from './team-templates.mjs'
import { SharedViewLibrary, defaultSharedViewsFile } from './shared-views.mjs'
import { SqliteLedger, ledgerDataVersion } from './sqlite-ledger.mjs'
import {
  MAX_TOOL_SOURCE_BYTES,
  boundToolData,
  normalizeToolMetadata,
  normalizeToolSource,
  parseToolOutput,
  resolvePipelineTemplate,
  runToolScript,
  validateToolInput,
} from './tool-library.mjs'
import {
  MAX_TICKET_TYPES,
  TICKET_TYPE_KEY_RE,
  TICKET_COLOR_TONES,
  defaultTicketTypes,
  normalizeTicketTypeDefinition,
  normalizeTicketTypes,
  repairTicketTypesForRoles,
} from './ticket-types.mjs'
import {
  DEFAULT_ITERATION_PRESET,
  ITERATION_PRESET_IDS,
  ITERATION_PRESETS,
  VERSION_SCHEMA_VERSION,
  buildIterationSummary,
  countVersionsStartedInGrant,
  currentVersionOf,
  deriveVersionProgress,
  earliestReleaseAt,
  initialIterationState,
  isVersionId,
  newWatchdog,
  normalizeIterationPolicy,
  normalizeIterationState,
  normalizeVersion,
  resolveIterationPolicy,
  sortVersions,
  summarizeVersion,
  validateIterationPolicyForRoles,
  versionIdNumber,
} from './iteration.mjs'
import {
  canonicalPathOf,
  normalizeRepoAccess,
  repoLevelForRoles,
  relativeInside,
} from './repo-access.mjs'

export { TeamError } from './team-errors.mjs'

export const TEAM_DIR = '.super-team'
export const SCHEMA_VERSION = 2
export const STATE_SCHEMA_VERSION = 2
export const TASK_SCHEMA_VERSION = 3
export const ITERATION_SCHEMA_VERSION = 1
export const DEFAULT_STEPS = ['planner', 'developer', 'tester', 'auditor']
const MAX_TOOL_DEPTH = 5

const ROLE_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/
const PRIORITY_RANK = { high: 0, normal: 1, low: 2 }
const TASK_TYPES = ['feature', 'bug', 'task', 'research', 'chore', 'epic']
const TASK_SEVERITIES = ['blocker', 'critical', 'major', 'minor', 'trivial']
const TICKET_RELATION_TYPES = ['relates_to', 'duplicates']
const TICKET_RESOLUTIONS = ['completed', 'duplicate', 'wontfix', 'obsolete', 'cancelled']
const TICKET_CLOSE_RESOLUTIONS = ['duplicate', 'wontfix', 'obsolete', 'cancelled']
const TASK_VIEW_LAYOUTS = ['list', 'board']
const TASK_VIEW_STATUSES = ['all', 'pending', 'active', 'delivering', 'ready_delivery', 'needs_human', 'delivered', 'cancelled']
const TASK_VIEW_ID_RE = /^W\d{4,}$/
const MAX_TASK_VIEWS = 50
const TICKET_FIELD_TYPES = ['text', 'number', 'date', 'checkbox', 'select']
const TICKET_FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/
const TICKET_FIELD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MAX_TICKET_FIELDS = 30
const MAX_TICKET_FIELD_OPTIONS = 50
const MAX_TICKET_FIELD_TEXT = 2000
const MAX_STEPS = 16
const MAX_CO_ASSIGNEES = 8
const MAX_MEMORY_NOTE_CHARS = 6000
const MAX_MEMORY_REPLACE_CHARS = 60000
const DEFAULT_MEMORY_EXCERPT_CHARS = 1600
const DEFAULT_PM_MEMORY_EXCERPT_CHARS = 1200
const MAX_MEMORY_READ_CHARS = 12000
const MAX_MEMORY_SEARCH_RESULTS = 20
const MAX_SUPPORTING_CONTEXT_CHARS = 10000
const MAX_WORKER_MEMORY_EXCERPT_CHARS = 5000
const MAX_DOCUMENT_TITLE_CHARS = 120
const MAX_DOCUMENT_FOLDER_NAME_CHARS = 80
const MAX_DOCUMENT_CONTENT_CHARS = 120000
const MAX_DOCUMENT_FOLDER_DEPTH = 5
const DEFAULT_DOCUMENT_READ_CHARS = 12000
const MAX_DOCUMENT_READ_CHARS = 40000
const MAX_DOCUMENT_SHARE_RECIPIENTS = 100
const DOCUMENT_ACTIONS = ['list', 'read', 'create', 'update', 'delete', 'share', 'folder_create', 'folder_update', 'folder_delete']
const NO_VALUE_RE = /^(none|n\/a|无|没有)$/i
const MIN_ROLE_WAKE_MINUTES = 5
const MAX_ROLE_WAKE_MINUTES = 1440
const DEFAULT_ROLE_WAKE_MINUTES = 30
const MAX_CODENAME_CHARS = 40
const MAX_ROLE_CHAT_MESSAGE_CHARS = 4000
const DEFAULT_REPO_ID = 'main'
const REPO_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/
const MAX_PARALLEL_WORKERS = 8
const DEFAULT_INTEGRATION_TIMEOUT_MS = 300000
const MEMORY_HISTORY_LIMIT = 5
const MIN_INTEGRATION_TIMEOUT_MS = 1000
const MAX_INTEGRATION_TIMEOUT_MS = 3600000
const MAX_INTEGRATION_COMMAND_CHARS = 2000
const WRITE_SCOPE_MODES = ['strict', 'advisory']
const MAX_EXCLUSIVE_SCOPES = 16
const MAX_RESOURCE_POOLS = 32
const MAX_ITEMS_PER_VERSION_LIMIT = 50
const MAX_TASK_MATERIAL_BYTES = 5 * 1024 * 1024
const MAX_TASK_MATERIAL_TEXT = 120000
const MAX_PREWORK_ENTRIES = 100
const TASK_PROGRESS_KINDS = ['prework', 'blocker', 'pending_version']
const DEFAULT_RESOURCE_POOLS = Object.freeze({
  qa: { members: ['tester'], capacity: 1 },
  audit: { members: ['auditor'], capacity: 1 },
})
const execAsync = promisify(exec)
const execFileAsync = promisify(execFile)
const CODENAME_POOL = [
  '青禾', '小满', '北辰', '云杉', '墨白', '南枝', '松果', '星野',
  '阿柚', '鹿鸣', '橘安', '听澜', '清和', '小篆', '月见', '知夏',
  '竹青', '霜降', '栗子', '鹿角', '风铃', '杏子', '麦冬', '花火',
  '乌木', '素桐', '初雪', '初夏', '山茶', '银杏', '钴蓝', '河豚',
  '海盐', '沙棘', '木槿', '棠梨', '荞麦', '溪石', '萤火', '糖霜',
]

const ROLE_SHORT = {
  pm: 'pm',
  planner: 'plan',
  balance: 'bal',
  developer: 'dev',
  tester: 'qa',
  auditor: 'audit',
}

const DEFAULT_ROLE_DEFS = {
  pm: {
    name: '项目经理（PM）',
    assignable: false,
    charter: '你是用户唯一接口：把需求变成可验收任务，决定优先级与派发，组织内部评审，汇总并交付最终结果。只在需要用户拍板、真实阻塞或最终交付时联系用户；不亲自完成具体业务实现。',
  },
  planner: {
    name: '策划 / 架构',
    assignable: true,
    charter: '把任务目标变成可执行的实现方案和可验证的验收标准。写清范围、步骤、风险和依赖；不写业务实现，不替用户擅自改需求。',
  },
  balance: {
    name: '数值 / 平衡',
    assignable: true,
    charter: '把设计意图转成可验证的数值模型（战斗、经济、成长曲线等），给出参数建议、验证指标和仿真证据；不直接改正式配置，由策划或开发落表。',
  },
  developer: {
    name: '开发',
    assignable: true,
    charter: '按已给出的目标、方案和验收标准实现改动。只修改授权范围，完成后提供改动说明与真实自测证据；不改验收标准，不伪造测试结果。',
  },
  tester: {
    name: '测试 / 验收',
    assignable: true,
    charter: '独立验证验收标准：检查真实产物、运行测试、复现问题。不要复述开发者的自我评价；通过时给出证据，不通过时给出可复现的失败证据并打回。',
  },
  auditor: {
    name: '审计 / 评审',
    assignable: true,
    charter: '只读审查最终改动：边界、安全、回归风险、文档与规则一致性。发现问题可以打回并要求修改；不要直接实现功能。',
  },
}

const LOCKS = new Map()
const STATE_SNAPSHOTS = new WeakMap()
const STATE_CACHE = new Map()

async function withRootLock(root, fn) {
  const key = path.resolve(root)
  const previous = LOCKS.get(key) ?? Promise.resolve()
  let release
  const current = new Promise(resolve => { release = resolve })
  const tail = previous.then(() => current, () => current)
  LOCKS.set(key, tail)
  await previous.catch(() => {})
  try {
    return await fn()
  } finally {
    release()
    if (LOCKS.get(key) === tail) LOCKS.delete(key)
  }
}

function nowIso() {
  return new Date().toISOString()
}

function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex')
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function summarizeToolInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { keys: [], sha256: null }
  const keys = Object.keys(input).sort()
  return { keys, sha256: sha256Text(canonicalJson(input)) }
}

function errorText(error, limit = 2000) {
  const code = error?.code ? `${error.code}: ` : ''
  return `${code}${error instanceof Error ? error.message : String(error)}`.slice(0, limit)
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

function compactString(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function assertString(value, field, { required = true, max = 20000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TeamError('INVALID_ARGS', `${field} is required`)
    return ''
  }
  if (typeof value !== 'string') throw new TeamError('INVALID_ARGS', `${field} must be a string`)
  const trimmed = value.trim()
  if (required && !trimmed) throw new TeamError('INVALID_ARGS', `${field} must not be empty`)
  if (trimmed.length > max) throw new TeamError('INVALID_ARGS', `${field} is longer than ${max} characters`)
  return trimmed
}

function assertStringArray(value, field, { required = false, maxItems = MAX_STEPS } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TeamError('INVALID_ARGS', `${field} is required`)
    return []
  }
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) {
    throw new TeamError('INVALID_ARGS', `${field} must be an array of non-empty strings`)
  }
  if (value.length > maxItems) throw new TeamError('INVALID_ARGS', `${field} cannot contain more than ${maxItems} items`)
  return value.map(item => item.trim())
}

function normalizeEmployeeName(raw, context = 'employee') {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') {
    throw new TeamError('INVALID_ARGS', `${context} name must be a string`)
  }
  const name = raw.trim()
  if (!name) throw new TeamError('INVALID_ARGS', `${context} name must not be empty`)
  if (name.length > MAX_CODENAME_CHARS) {
    throw new TeamError('INVALID_ARGS', `${context} name is longer than ${MAX_CODENAME_CHARS} characters`)
  }
  return name
}

function normalizeEmployeeWake(raw, context = 'employee') {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    throw new TeamError('INVALID_ARGS', `${context} wake must be an object like { "enabled": true, "every_minutes": 30 }`)
  }
  if (source.enabled !== undefined && typeof source.enabled !== 'boolean') {
    throw new TeamError('INVALID_ARGS', `${context} wake.enabled must be a boolean`)
  }
  const every = source.every_minutes ?? source.everyMinutes
  if (every !== undefined && (!Number.isInteger(every) || every < MIN_ROLE_WAKE_MINUTES || every > MAX_ROLE_WAKE_MINUTES)) {
    throw new TeamError('INVALID_ARGS', `${context} wake.every_minutes must be an integer between ${MIN_ROLE_WAKE_MINUTES} and ${MAX_ROLE_WAKE_MINUTES}`)
  }
  return {
    enabled: source.enabled === true,
    every_minutes: every ?? DEFAULT_ROLE_WAKE_MINUTES,
  }
}

function employeeUsesSeat(employee) {
  return Boolean(employee?.wake?.enabled || employee?.dispatch_via_chat)
}

function memoryBlocks(content) {
  const blocks = []
  for (const line of String(content ?? '').split('\n')) {
    if (/^- \[\d{4}-\d{2}-\d{2}T[^\]]+\]/.test(line)) {
      blocks.push({ type: 'entry', lines: [line] })
    } else if (blocks.length > 0 && blocks[blocks.length - 1].type === 'entry' && /^\s+\S/.test(line)) {
      blocks[blocks.length - 1].lines.push(line)
    } else {
      blocks.push({ type: 'raw', lines: [line] })
    }
  }
  return blocks
}

export function generateEmployeeName(used = new Set()) {
  const available = CODENAME_POOL.filter((name) => !used.has(name))
  if (available.length > 0) return available[randomInt(available.length)]
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidates = CODENAME_POOL.map((name) => `${name}${suffix}`).filter((name) => !used.has(name))
    if (candidates.length > 0) return candidates[randomInt(candidates.length)]
  }
  throw new TeamError('CODENAME_POOL_EXHAUSTED', 'no unique employee name is available')
}

function employeeNameKey(name) {
  return String(name ?? '').trim().normalize('NFKC').toLowerCase()
}

function employeeNamesInUse(employees = [], excludeUid = null) {
  return new Set(employees
    .filter(employee => employee.uid !== excludeUid)
    .map(employee => employeeNameKey(employee.name)))
}

function normalizeWriteScope(scope) {
  let value = String(scope ?? '').trim().replace(/\\/g, '/')
  if (!value) return null
  while (value.startsWith('./')) value = value.slice(2)
  value = value.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!value) return '*'
  // Wildcards, drives, parent traversal and other uncertain patterns lock the whole project.
  if (/[*?\[\]{}]/.test(value) || /^[A-Za-z]:/.test(value) || value.split('/').includes('..')) return '*'
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function taskWriteLocks(task) {
  const scopes = Array.isArray(task?.write_scopes) ? task.write_scopes : []
  return scopes.map(normalizeWriteScope).filter(Boolean)
}

function writeScopesOverlap(a, b) {
  if (a === '*' || b === '*') return true
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

function writeScopeOverlaps(left, right) {
  if ((left.repo_id ?? DEFAULT_REPO_ID) !== (right.repo_id ?? DEFAULT_REPO_ID)) return []
  const a = taskWriteLocks(left)
  const b = taskWriteLocks(right)
  const overlaps = []
  for (const scope of a) {
    for (const other of b) {
      if (writeScopesOverlap(scope, other)) {
        overlaps.push({ scope, other_scope: other })
      }
    }
  }
  return overlaps
}

function writeScopesConflict(left, right) {
  return writeScopeOverlaps(left, right).length > 0
}

function normalizeExclusiveScopes(raw, field = 'exclusive_scopes') {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new TeamError('INVALID_ARGS', `${field} must be an array of resource names`)
  const scopes = []
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new TeamError('INVALID_ARGS', `${field} must contain non-empty resource names`)
    }
    const scope = item.trim()
    if (scope.length > 60) throw new TeamError('INVALID_ARGS', `${field} entries must be at most 60 characters`)
    if (!scopes.includes(scope)) scopes.push(scope)
  }
  if (scopes.length > MAX_EXCLUSIVE_SCOPES) {
    throw new TeamError('INVALID_ARGS', `${field} cannot contain more than ${MAX_EXCLUSIVE_SCOPES} resource names`)
  }
  return scopes
}

function normalizeResourcePools(raw, roles, maxParallelWorkers) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('CONFIG_INVALID', 'settings.resourcePools must be an object like { "qa": { "members": ["tester"], "capacity": 1 } }')
  }
  const entries = Object.entries(raw)
  if (entries.length > MAX_RESOURCE_POOLS) {
    throw new TeamError('CONFIG_INVALID', `settings.resourcePools cannot contain more than ${MAX_RESOURCE_POOLS} pools`)
  }
  const pools = {}
  for (const [name, rawPool] of entries) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(name)) {
      throw new TeamError('CONFIG_INVALID', `settings.resourcePools name ${JSON.stringify(name)} must use letters, digits, "_" or "-" and be at most 40 characters`)
    }
    if (!rawPool || typeof rawPool !== 'object' || Array.isArray(rawPool)) {
      throw new TeamError('CONFIG_INVALID', `settings.resourcePools.${name} must be an object with members and capacity`)
    }
    if (!Array.isArray(rawPool.members) || rawPool.members.length === 0) {
      throw new TeamError('CONFIG_INVALID', `settings.resourcePools.${name}.members must be a non-empty array of role ids`)
    }
    const members = []
    for (const member of rawPool.members) {
      if (typeof member !== 'string' || !member.trim()) {
        throw new TeamError('CONFIG_INVALID', `settings.resourcePools.${name}.members must contain non-empty role ids`)
      }
      const roleId = member.trim()
      if (!roles[roleId] || !roles[roleId].assignable) {
        throw new TeamError('CONFIG_INVALID', `settings.resourcePools.${name} references ${roleId}, which is not an assignable role`)
      }
      if (!members.includes(roleId)) members.push(roleId)
    }
    const capacity = rawPool.capacity === undefined ? 1 : rawPool.capacity
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > Math.max(1, maxParallelWorkers)) {
      throw new TeamError('CONFIG_INVALID', `settings.resourcePools.${name}.capacity must be an integer between 1 and maxParallelWorkers (${maxParallelWorkers})`)
    }
    pools[name] = { members, capacity }
  }
  return pools
}

function defaultResourcePoolsForRoles(roles) {
  const pools = {}
  for (const [name, pool] of Object.entries(DEFAULT_RESOURCE_POOLS)) {
    if (pool.members.every(roleId => roles[roleId]?.assignable)) {
      pools[name] = { members: [...pool.members], capacity: pool.capacity }
    }
  }
  return pools
}

function reconcileResourcePoolsForRoles(pools, roles, maxParallelWorkers) {
  if (pools === undefined || pools === null) pools = {}
  if (typeof pools !== 'object' || Array.isArray(pools)) {
    throw new TeamError('CONFIG_INVALID', 'settings.resourcePools must be an object of named pools')
  }
  const next = {}
  for (const [name, pool] of Object.entries(pools ?? {})) {
    if (!pool || typeof pool !== 'object' || Array.isArray(pool) || !Array.isArray(pool.members)) {
      throw new TeamError('CONFIG_INVALID', `settings.resourcePools.${name} must be an object with members and capacity`)
    }
    const members = pool.members.filter(roleId => typeof roleId === 'string' && roles[roleId]?.assignable)
    if (members.length > 0) next[name] = { ...pool, members }
  }
  return normalizeResourcePools(next, roles, Math.max(1, maxParallelWorkers))
}

function sanitizeMaterialName(raw) {
  const value = String(raw ?? '').trim()
  if (!value) throw new TeamError('INVALID_ARGS', 'name is required for a task material')
  if (value.length > 120) throw new TeamError('INVALID_ARGS', 'task material name is longer than 120 characters')
  const safe = value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\.+$/g, '').trim()
  if (!safe || safe === '.' || safe === '..') throw new TeamError('INVALID_ARGS', 'task material name is invalid')
  return safe
}

function stableOutput(text, max = 6000) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)}\n...[truncated]`
}

function normalizeTaskModelOverrides(raw, steps, config) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('INVALID_ARGS', 'model_overrides must be an object keyed by role id or step:<index>')
  }
  const overrides = {}
  for (const [key, value] of Object.entries(raw)) {
    let label = key
    if (/^step:\d+$/.test(key)) {
      const index = Number(key.slice('step:'.length))
      if (index < 0 || index >= steps.length) {
        throw new TeamError('INVALID_ARGS', `model_overrides.${key} references a step outside this task`)
      }
    } else if (!config.roles[key]) {
      throw new TeamError('INVALID_ARGS', `model_overrides.${key} references an unknown role`)
    }
    let model
    try {
      model = normalizeRoleModel(value, label)
    } catch (error) {
      throw new TeamError('INVALID_ARGS', `model_overrides.${key} must be a model object like { "provider": "...", "model": "..." }`)
    }
    if (!model) throw new TeamError('INVALID_ARGS', `model_overrides.${key} must be a non-empty model object`)
    overrides[key] = model
  }
  return overrides
}

function normalizeTaskBudget(raw) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('INVALID_ARGS', 'budget must be an object like { "max_steps": 40, "soft_minutes": 20, "max_output_chars": 4000 }')
  }
  const budget = {}
  if (raw.max_steps !== undefined) {
    if (!Number.isInteger(raw.max_steps) || raw.max_steps < 1 || raw.max_steps > 200) {
      throw new TeamError('INVALID_ARGS', 'budget.max_steps must be an integer between 1 and 200')
    }
    budget.max_steps = raw.max_steps
  }
  if (raw.soft_minutes !== undefined) {
    if (!Number.isInteger(raw.soft_minutes) || raw.soft_minutes < 1 || raw.soft_minutes > 1440) {
      throw new TeamError('INVALID_ARGS', 'budget.soft_minutes must be an integer between 1 and 1440')
    }
    budget.soft_minutes = raw.soft_minutes
  }
  if (raw.max_output_chars !== undefined) {
    if (!Number.isInteger(raw.max_output_chars) || raw.max_output_chars < 200 || raw.max_output_chars > 20000) {
      throw new TeamError('INVALID_ARGS', 'budget.max_output_chars must be an integer between 200 and 20000')
    }
    budget.max_output_chars = raw.max_output_chars
  }
  return Object.keys(budget).length > 0 ? budget : null
}

function normalizeTaskType(value, ticketTypes) {
  const chosen = value === undefined || value === null || value === '' ? 'task' : value
  const allowed = Array.isArray(ticketTypes) ? ticketTypes.map(type => type.key) : TASK_TYPES
  if (typeof chosen !== 'string' || !allowed.includes(chosen)) {
    throw new TeamError('INVALID_ARGS', `type must be one of ${allowed.join(', ')}`)
  }
  return chosen
}

function normalizeTaskSeverity(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !TASK_SEVERITIES.includes(value)) {
    throw new TeamError('INVALID_ARGS', `severity must be one of ${TASK_SEVERITIES.join(', ')} or null`)
  }
  return value
}

function normalizeTaskLabels(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new TeamError('INVALID_ARGS', 'labels must be an array of strings')
  const labels = []
  for (const raw of value) {
    if (typeof raw !== 'string' || !raw.trim()) throw new TeamError('INVALID_ARGS', 'labels must contain only non-empty strings')
    const label = raw.trim()
    if (label.length > 40) throw new TeamError('INVALID_ARGS', 'each label must be at most 40 characters')
    if (!labels.includes(label)) labels.push(label)
  }
  if (labels.length > 20) throw new TeamError('INVALID_ARGS', 'a task can have at most 20 labels')
  return labels
}

function normalizeCoAssigneeRoles(value, config, primary = null) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new TeamError('INVALID_ARGS', 'assignee_roles must be an array of role ids')
  const roles = []
  for (const raw of value) {
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new TeamError('INVALID_ARGS', 'assignee_roles must contain only non-empty role ids')
    }
    const roleId = raw.trim()
    const role = config.roles[roleId]
    if (!role) throw new TeamError('INVALID_ARGS', `assignee_roles references unknown role ${JSON.stringify(roleId)}`)
    if (!role.assignable) throw new TeamError('INVALID_ARGS', `role ${roleId} cannot be a ticket assignee`)
    if (roleId !== primary && !roles.includes(roleId)) roles.push(roleId)
  }
  if (roles.length > MAX_CO_ASSIGNEES) {
    throw new TeamError('INVALID_ARGS', `assignee_roles cannot contain more than ${MAX_CO_ASSIGNEES} extra roles`)
  }
  return roles
}

function ticketAssigneeRoles(task) {
  const primary = task?.assignee_role ?? task?.steps?.[task?.currentIndex ?? 0] ?? task?.steps?.[0] ?? null
  const extras = Array.isArray(task?.co_assignee_roles) ? task.co_assignee_roles : []
  const roles = []
  for (const roleId of [primary, ...extras]) {
    if (typeof roleId === 'string' && roleId && !roles.includes(roleId)) roles.push(roleId)
  }
  return roles
}

function normalizeTaskRelations(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new TeamError('INVALID_ARGS', 'relations must be an array')
  const relations = []
  const seen = new Set()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TeamError('INVALID_ARGS', 'each relation must be an object like { "type": "relates_to", "task_id": "T0001" }')
    }
    const type = raw.type
    if (!TICKET_RELATION_TYPES.includes(type)) {
      throw new TeamError('INVALID_ARGS', `relation type must be one of ${TICKET_RELATION_TYPES.join(', ')}`)
    }
    if (typeof raw.task_id !== 'string' || !/^T\d+$/.test(raw.task_id)) {
      throw new TeamError('INVALID_ARGS', 'relation task_id must be an existing task id such as T0001')
    }
    const key = `${type}:${raw.task_id}`
    if (seen.has(key)) continue
    seen.add(key)
    relations.push({ type, task_id: raw.task_id })
  }
  if (relations.length > 64) throw new TeamError('INVALID_ARGS', 'a task can have at most 64 relations')
  return relations
}

function normalizeTicketFieldInput(raw, errorCode = 'TICKET_FIELDS_INVALID') {
  const fail = (message) => { throw new TeamError(errorCode, message) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('ticket field definition must be an object')
  const key = typeof raw.key === 'string' ? raw.key.trim() : ''
  if (!TICKET_FIELD_KEY_RE.test(key)) {
    fail('field key must start with a lowercase letter and contain only lowercase letters, digits, or "_" (at most 32 characters)')
  }
  const label = typeof raw.label === 'string' ? raw.label.trim() : ''
  if (!label || label.length > 60) fail(`label for field "${key}" must be 1-60 characters`)
  const type = raw.type
  if (!TICKET_FIELD_TYPES.includes(type)) {
    fail(`type for field "${key}" must be one of ${TICKET_FIELD_TYPES.join(', ')}`)
  }
  let options = []
  if (type === 'select') {
    if (!Array.isArray(raw.options)) fail(`select field "${key}" requires an options array`)
    for (const option of raw.options) {
      if (typeof option !== 'string' || !option.trim()) fail(`options for field "${key}" must be non-empty strings`)
      const clean = option.trim()
      if (clean.length > 80) fail(`each option for field "${key}" must be at most 80 characters`)
      if (options.includes(clean)) fail(`field "${key}" has duplicate option ${JSON.stringify(clean)}`)
      options.push(clean)
    }
    if (options.length === 0) fail(`select field "${key}" requires at least one option`)
    if (options.length > MAX_TICKET_FIELD_OPTIONS) {
      fail(`select field "${key}" allows at most ${MAX_TICKET_FIELD_OPTIONS} options`)
    }
  }
  const optionColors = {}
  if (type === 'select' && raw.option_colors !== undefined && raw.option_colors !== null) {
    if (typeof raw.option_colors !== 'object' || Array.isArray(raw.option_colors)) {
      fail(`option_colors for field "${key}" must be an object mapping option labels to theme tones`)
    }
    for (const [option, tone] of Object.entries(raw.option_colors)) {
      if (!options.includes(option)) continue
      if (typeof tone !== 'string' || !TICKET_COLOR_TONES.includes(tone)) {
        fail(`option_colors for field "${key}" must use one of ${TICKET_COLOR_TONES.join(', ')}`)
      }
      optionColors[option] = tone
    }
  }
  let description = ''
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== 'string') fail(`description for field "${key}" must be a string`)
    description = raw.description.trim()
    if (description.length > 200) fail(`description for field "${key}" must be at most 200 characters`)
  }
  return { key, label, type, options, option_colors: optionColors, description }
}

function isValidTicketFieldDate(value) {
  const match = TICKET_FIELD_DATE_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1900 || month < 1 || month > 12 || day < 1) return false
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day <= daysInMonth
}

function normalizeTicketFieldValue(field, value) {
  const invalid = (expected) => {
    throw new TeamError('TICKET_FIELD_VALUE_INVALID', `field "${field.key}" expects ${expected}`)
  }
  switch (field.type) {
    case 'text': {
      if (typeof value !== 'string' || !value.trim()) invalid('non-empty text')
      const text = value.trim()
      if (text.length > MAX_TICKET_FIELD_TEXT) invalid(`text of at most ${MAX_TICKET_FIELD_TEXT} characters`)
      return text
    }
    case 'select':
      if (typeof value !== 'string' || !field.options.includes(value)) {
        invalid(`one of: ${field.options.join(', ')}`)
      }
      return value
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) invalid('a finite number')
      return value
    case 'date':
      if (typeof value !== 'string' || !isValidTicketFieldDate(value)) invalid('a valid date in YYYY-MM-DD form')
      return value
    case 'checkbox':
      if (typeof value !== 'boolean') invalid('true or false')
      return value
    default:
      invalid(`a value for supported field type ${field.type}`)
  }
}

function normalizeCustomFieldPatch(raw, fields) {
  if (raw === undefined) return {}
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('TICKET_FIELD_VALUE_INVALID', 'custom_fields must be an object keyed by field key; use null values to clear individual fields')
  }
  const byKey = new Map(fields.map(field => [field.key, field]))
  const patch = {}
  for (const [key, value] of Object.entries(raw)) {
    const field = byKey.get(key)
    if (!field) {
      throw new TeamError('TICKET_FIELD_UNKNOWN', `custom_fields references undefined field "${key}"; define it with superteam_ticket_fields first`)
    }
    patch[key] = value === null ? null : normalizeTicketFieldValue(field, value)
  }
  return patch
}

function applyTaskCustomFieldPatch(current, raw, fields) {
  const patch = normalizeCustomFieldPatch(raw, fields)
  const next = { ...(current && typeof current === 'object' && !Array.isArray(current) ? current : {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key]
    else next[key] = value
  }
  return next
}

function normalizeTaskViewCustomFieldFilters(raw, fields) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('INVALID_ARGS', 'filters.custom_fields must be an object keyed by defined custom field key')
  }
  const byKey = new Map(fields.map(field => [field.key, field]))
  const filters = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null || value === '') continue
    const field = byKey.get(key)
    if (!field) {
      throw new TeamError('INVALID_ARGS', `filters.custom_fields references undefined field "${key}"`)
    }
    try {
      filters[key] = normalizeTicketFieldValue(field, value)
    } catch (error) {
      if (!(error instanceof TeamError)) throw error
      throw new TeamError('INVALID_ARGS', `filters.custom_fields.${key} is invalid: ${error.message}`)
    }
  }
  return filters
}

function sanitizeTaskViewCustomFieldFilters(raw, fields) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const byKey = new Map(fields.map(field => [field.key, field]))
  const filters = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null || value === '') continue
    const field = byKey.get(key)
    if (!field) continue
    try {
      filters[key] = normalizeTicketFieldValue(field, value)
    } catch {
      // A saved-view condition that no longer fits its field definition is
      // ignored rather than hiding tasks or breaking the whole view.
    }
  }
  return filters
}

function validateTaskParent(parentId, taskId, tasks) {
  if (parentId === null || parentId === undefined || parentId === '') return null
  if (typeof parentId !== 'string' || !/^T\d+$/.test(parentId)) {
    throw new TeamError('INVALID_ARGS', 'parent_id must be an existing task id or null')
  }
  if (taskId && parentId === taskId) throw new TeamError('TICKET_HIERARCHY_CYCLE', 'a ticket cannot be its own parent')
  const parent = tasks.find(task => task.id === parentId)
  if (!parent) throw new TeamError('TICKET_PARENT_NOT_FOUND', `parent ticket ${parentId} does not exist`)
  const seen = new Set(taskId ? [taskId] : [])
  let current = parent
  while (current) {
    if (seen.has(current.id)) throw new TeamError('TICKET_HIERARCHY_CYCLE', 'the parent chain would create a cycle')
    seen.add(current.id)
    if (!current.parent_id) break
    current = tasks.find(task => task.id === current.parent_id)
  }
  return parentId
}

function validateTaskRelations(relations, taskId, tasks) {
  for (const relation of relations) {
    if (relation.task_id === taskId) throw new TeamError('TICKET_RELATION_INVALID', 'a ticket cannot relate to itself')
    if (!tasks.some(task => task.id === relation.task_id)) {
      throw new TeamError('TICKET_RELATION_INVALID', `relation references unknown task ${relation.task_id}`)
    }
  }
  return relations
}

function makeDefaultConfig(projectName, { codenames = true } = {}) {
  const createdAt = nowIso()
  const roles = structuredClone(DEFAULT_ROLE_DEFS)
  for (const role of Object.values(roles)) {
    delete role.charter
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    project: { name: projectName, goal: '' },
    createdAt,
    settings: {
      maxFailures: 3,
      staleAfterMinutes: 30,
      memoryWarnChars: 8000,
      memoryMaxEntries: 40,
      memoryRetentionDays: 90,
      memoryExcerptChars: DEFAULT_MEMORY_EXCERPT_CHARS,
      pmMemoryExcerptChars: DEFAULT_PM_MEMORY_EXCERPT_CHARS,
      recentDeliveriesInStatus: 5,
      defaultSteps: [...DEFAULT_STEPS],
      maxParallelWorkers: 1,
      integrationCommand: '',
      integrationTimeoutMs: DEFAULT_INTEGRATION_TIMEOUT_MS,
      roleConcurrency: {},
      lockLeaseMinutes: 60,
      writeScopeMode: 'strict',
      resourcePools: defaultResourcePoolsForRoles(roles),
      maxItemsPerVersion: null,
    },
    iteration: normalizeIterationPolicy({ preset: DEFAULT_ITERATION_PRESET }),
    roles,
    ticket_types: defaultTicketTypes(roles, DEFAULT_STEPS),
  }
}

function makeDefaultState() {
  return { schemaVersion: STATE_SCHEMA_VERSION, nextTaskNumber: 1, tasks: [], updatedAt: nowIso() }
}

function normalizeRoleModel(rawModel, context = 'model') {
  if (rawModel === undefined || rawModel === null) return null
  if (typeof rawModel === 'string' && (rawModel.trim() === '' || rawModel.trim().toLowerCase() === 'inherit')) return null
  if (typeof rawModel !== 'object' || Array.isArray(rawModel)) {
    throw new TeamError('INVALID_ARGS', `${context} must be null or an object like { "provider": "...", "model": "..." }`)
  }
  const provider = typeof rawModel.provider === 'string' ? rawModel.provider.trim() : ''
  const model = typeof rawModel.model === 'string' ? rawModel.model.trim() : ''
  if (!provider || !model) {
    throw new TeamError('INVALID_ARGS', `${context} must include non-empty provider and model`)
  }
  const rawEffort = rawModel.reasoning_effort ?? rawModel.reasoningEffort
  if (rawEffort !== undefined && rawEffort !== null && typeof rawEffort !== 'string') {
    throw new TeamError('INVALID_ARGS', `${context} reasoning_effort must be a string when present`)
  }
  const reasoningEffort = typeof rawEffort === 'string' ? rawEffort.trim() : ''
  return {
    provider,
    model,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  }
}

function normalizeRepoIntegrationCommand(value, context) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new TeamError('CONFIG_INVALID', `${context} must be a string`)
  const command = value.trim()
  if (command.length > MAX_INTEGRATION_COMMAND_CHARS) {
    throw new TeamError('CONFIG_INVALID', `${context} is longer than ${MAX_INTEGRATION_COMMAND_CHARS} characters`)
  }
  return command
}

function normalizeRepoIntegrationTimeout(value, fallback) {
  return Number.isInteger(value)
    && value >= MIN_INTEGRATION_TIMEOUT_MS
    && value <= MAX_INTEGRATION_TIMEOUT_MS
    ? value
    : fallback
}

function normalizeRepoEntries(rawRepos, fallback, roles) {
  if (!Array.isArray(rawRepos)) throw new TeamError('CONFIG_INVALID', 'repos must be an array')
  const seen = new Set()
  const repos = []
  for (const [index, raw] of rawRepos.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TeamError('CONFIG_INVALID', `repos[${index}] must be an object`)
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!REPO_ID_RE.test(id)) {
      throw new TeamError('CONFIG_INVALID', `repos[${index}].id must match lowercase letters, digits, "_" or "-" and be at most 40 characters`)
    }
    if (seen.has(id)) throw new TeamError('CONFIG_INVALID', `repos contains duplicate id ${id}`)
    seen.add(id)
    const pathText = typeof raw.path === 'string' && raw.path.trim() ? raw.path.trim() : (id === DEFAULT_REPO_ID ? '.' : '')
    if (!pathText) throw new TeamError('CONFIG_INVALID', `repos[${index}].path is required`)
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id
    const rawAccess = raw.access
    const accessExplicit = raw.accessExplicit !== undefined
      ? Boolean(raw.accessExplicit)
      : rawAccess !== undefined && rawAccess !== null
    repos.push({
      id,
      name,
      path: pathText,
      integrationCommand: normalizeRepoIntegrationCommand(raw.integrationCommand ?? raw.integration_command ?? '', `repos[${index}].integration_command`),
      integrationTimeoutMs: normalizeRepoIntegrationTimeout(raw.integrationTimeoutMs ?? raw.integration_timeout_ms, fallback.integrationTimeoutMs),
      enabled: raw.enabled === undefined ? true : raw.enabled === true,
      access: normalizeRepoAccess(accessExplicit ? rawAccess : undefined, roles, {
        field: `repos[${index}].access`,
        errorCode: 'CONFIG_INVALID',
        defaultOpen: !accessExplicit,
      }),
      accessExplicit,
    })
  }
  if (!seen.has(DEFAULT_REPO_ID)) {
    repos.unshift({
      id: DEFAULT_REPO_ID,
      name: '主仓库',
      path: '.',
      integrationCommand: fallback.integrationCommand ?? '',
      integrationTimeoutMs: fallback.integrationTimeoutMs ?? DEFAULT_INTEGRATION_TIMEOUT_MS,
      enabled: true,
      access: normalizeRepoAccess(undefined, roles, { field: 'repos.main.access', errorCode: 'CONFIG_INVALID', defaultOpen: true }),
      accessExplicit: false,
    })
  }
  return repos
}

function normalizeConfig(raw, projectName) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('CONFIG_INVALID', '.super-team/config.json must contain a JSON object')
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new TeamError(
      'EMPLOYEE_MIGRATION_REQUIRED',
      `.super-team/config.json is schemaVersion ${JSON.stringify(raw.schemaVersion)}; this version stores employee identities, roles, memory, chats and inbox in SQLite. Run node scripts/migrate-to-sqlite.mjs <project-root> first.`,
    )
  }
  if (!raw.roles || typeof raw.roles !== 'object' || Array.isArray(raw.roles)) {
    throw new TeamError('CONFIG_INVALID', '.super-team/config.json must define roles')
  }
  const defaults = makeDefaultConfig(projectName, { codenames: false })
  const roles = {}
  for (const [roleId, def] of Object.entries(raw.roles)) {
    if (!ROLE_ID_RE.test(roleId)) {
      throw new TeamError('CONFIG_INVALID', `invalid role id ${JSON.stringify(roleId)}; use lowercase letters, digits, "_" or "-"`)
    }
    if (!def || typeof def !== 'object') throw new TeamError('CONFIG_INVALID', `role ${roleId} must be an object`)
    const name = typeof def.name === 'string' && def.name.trim() ? def.name.trim() : roleId
    roles[roleId] = {
      name,
      assignable: def.assignable === undefined ? roleId !== 'pm' : Boolean(def.assignable),
    }
  }
  if (Object.keys(roles).length === 0) throw new TeamError('CONFIG_INVALID', '.super-team/config.json must define at least one role')
  if (!Object.values(roles).some(role => role.assignable)) {
    throw new TeamError('CONFIG_INVALID', '.super-team/config.json must define at least one assignable role')
  }
  const rawSettings = raw.settings && typeof raw.settings === 'object' ? raw.settings : {}
  const positiveInt = (value, fallback) => Number.isInteger(value) && value > 0 ? value : fallback
  const memoryExcerptChars = positiveInt(rawSettings.memoryExcerptChars, defaults.settings.memoryExcerptChars)
  const pmMemoryExcerptChars = positiveInt(rawSettings.pmMemoryExcerptChars, defaults.settings.pmMemoryExcerptChars)
  const memoryMaxEntries = Number.isInteger(rawSettings.memoryMaxEntries)
    && rawSettings.memoryMaxEntries >= 5 && rawSettings.memoryMaxEntries <= 200
    ? rawSettings.memoryMaxEntries
    : defaults.settings.memoryMaxEntries
  const memoryRetentionDays = Number.isInteger(rawSettings.memoryRetentionDays)
    && rawSettings.memoryRetentionDays >= 0 && rawSettings.memoryRetentionDays <= 3650
    ? rawSettings.memoryRetentionDays
    : defaults.settings.memoryRetentionDays
  const configuredSteps = Array.isArray(rawSettings.defaultSteps) && rawSettings.defaultSteps.length > 0
    ? rawSettings.defaultSteps.filter(step => typeof step === 'string' && roles[step]?.assignable).slice(0, MAX_STEPS)
    : []
  const defaultSteps = configuredSteps.length > 0
    ? configuredSteps
    : Object.entries(roles).filter(([, role]) => role.assignable).map(([roleId]) => roleId).slice(0, MAX_STEPS)
  const ticketTypes = repairTicketTypesForRoles(
    Array.isArray(raw.ticket_types) ? raw.ticket_types : defaultTicketTypes(roles, defaultSteps),
    roles,
    defaultSteps,
  )
  const maxParallelWorkers = Number.isInteger(rawSettings.maxParallelWorkers)
    ? Math.min(MAX_PARALLEL_WORKERS, Math.max(1, rawSettings.maxParallelWorkers))
    : defaults.settings.maxParallelWorkers
  const writeScopeMode = rawSettings.writeScopeMode ?? rawSettings.write_scope_mode ?? defaults.settings.writeScopeMode
  if (!WRITE_SCOPE_MODES.includes(writeScopeMode)) {
    throw new TeamError('CONFIG_INVALID', `settings.writeScopeMode must be one of ${WRITE_SCOPE_MODES.join(', ')}`)
  }
  const rawMaxItemsPerVersion = rawSettings.maxItemsPerVersion ?? rawSettings.max_items_per_version ?? defaults.settings.maxItemsPerVersion
  let maxItemsPerVersion = null
  if (rawMaxItemsPerVersion !== null && rawMaxItemsPerVersion !== undefined) {
    if (!Number.isInteger(rawMaxItemsPerVersion)
      || rawMaxItemsPerVersion < 1
      || rawMaxItemsPerVersion > MAX_ITEMS_PER_VERSION_LIMIT) {
      throw new TeamError('CONFIG_INVALID', `settings.maxItemsPerVersion must be null or an integer between 1 and ${MAX_ITEMS_PER_VERSION_LIMIT}`)
    }
    maxItemsPerVersion = rawMaxItemsPerVersion
  }
  let integrationCommand = defaults.settings.integrationCommand
  if (rawSettings.integrationCommand !== undefined) {
    if (typeof rawSettings.integrationCommand !== 'string') {
      throw new TeamError('CONFIG_INVALID', 'settings.integrationCommand must be a string')
    }
    integrationCommand = rawSettings.integrationCommand.trim()
    if (integrationCommand.length > MAX_INTEGRATION_COMMAND_CHARS) {
      throw new TeamError('CONFIG_INVALID', `settings.integrationCommand is longer than ${MAX_INTEGRATION_COMMAND_CHARS} characters`)
    }
  }
  const integrationTimeoutMs = Number.isInteger(rawSettings.integrationTimeoutMs)
    && rawSettings.integrationTimeoutMs >= MIN_INTEGRATION_TIMEOUT_MS
    && rawSettings.integrationTimeoutMs <= MAX_INTEGRATION_TIMEOUT_MS
    ? rawSettings.integrationTimeoutMs
    : defaults.settings.integrationTimeoutMs
  const lockLeaseMinutes = Number.isInteger(rawSettings.lockLeaseMinutes)
    && rawSettings.lockLeaseMinutes >= 1
    && rawSettings.lockLeaseMinutes <= 1440
    ? rawSettings.lockLeaseMinutes
    : defaults.settings.lockLeaseMinutes
  const roleConcurrency = {}
  if (rawSettings.roleConcurrency !== undefined && rawSettings.roleConcurrency !== null) {
    if (typeof rawSettings.roleConcurrency !== 'object' || Array.isArray(rawSettings.roleConcurrency)) {
      throw new TeamError('CONFIG_INVALID', 'settings.roleConcurrency must be an object like { "developer": 2 }')
    }
    for (const [roleId, rawLimit] of Object.entries(rawSettings.roleConcurrency)) {
      const role = roles[roleId]
      if (!role || !role.assignable) {
        throw new TeamError('CONFIG_INVALID', `settings.roleConcurrency references ${roleId}, which is not an assignable role`)
      }
      if (!Number.isInteger(rawLimit) || rawLimit < 1) {
        throw new TeamError('CONFIG_INVALID', `settings.roleConcurrency.${roleId} must be a positive integer`)
      }
      roleConcurrency[roleId] = Math.min(maxParallelWorkers, rawLimit)
    }
  }
  const rawResourcePools = rawSettings.resourcePools ?? rawSettings.resource_pools
  const resourcePools = reconcileResourcePoolsForRoles(
    rawResourcePools === undefined ? defaultResourcePoolsForRoles(roles) : rawResourcePools,
    roles,
    maxParallelWorkers,
  )
  const settings = {
    maxFailures: positiveInt(rawSettings.maxFailures, defaults.settings.maxFailures),
    staleAfterMinutes: positiveInt(rawSettings.staleAfterMinutes, defaults.settings.staleAfterMinutes),
    memoryWarnChars: positiveInt(rawSettings.memoryWarnChars, defaults.settings.memoryWarnChars),
    memoryExcerptChars: Math.min(memoryExcerptChars, MAX_WORKER_MEMORY_EXCERPT_CHARS),
    pmMemoryExcerptChars: Math.min(pmMemoryExcerptChars, MAX_MEMORY_READ_CHARS),
    memoryMaxEntries,
    memoryRetentionDays,
    recentDeliveriesInStatus: positiveInt(rawSettings.recentDeliveriesInStatus, defaults.settings.recentDeliveriesInStatus),
    defaultSteps,
    maxParallelWorkers,
    integrationCommand,
    integrationTimeoutMs,
    roleConcurrency,
    lockLeaseMinutes,
    writeScopeMode,
    resourcePools,
    maxItemsPerVersion,
  }
  const rawProject = raw.project && typeof raw.project === 'object' ? raw.project : {}
  const repos = raw.repos === undefined
    ? null
    : normalizeRepoEntries(raw.repos, {
        integrationCommand: settings.integrationCommand,
        integrationTimeoutMs: settings.integrationTimeoutMs,
      }, roles)
  let releaseRepoId = null
  if (raw.release_repo_id !== undefined && raw.release_repo_id !== null && raw.release_repo_id !== '') {
    if (typeof raw.release_repo_id !== 'string' || !raw.release_repo_id.trim()) {
      throw new TeamError('CONFIG_INVALID', 'release_repo_id must be a repository id or null')
    }
    releaseRepoId = raw.release_repo_id.trim()
    const effectiveRepos = repos ?? [{ id: DEFAULT_REPO_ID }]
    if (!effectiveRepos.some(repo => repo.id === releaseRepoId)) {
      throw new TeamError('CONFIG_INVALID', `release_repo_id ${JSON.stringify(releaseRepoId)} is not a configured repository`)
    }
  }
  return {
    ...raw,
    schemaVersion: SCHEMA_VERSION,
    project: {
      name: typeof rawProject.name === 'string' ? rawProject.name : projectName,
      goal: typeof rawProject.goal === 'string' ? rawProject.goal : '',
    },
    iteration: normalizeIterationPolicy(raw.iteration),
    settings,
    roles,
    ticket_types: ticketTypes,
    ...(repos ? { repos } : {}),
    ...(releaseRepoId ? { release_repo_id: releaseRepoId } : {}),
  }
}

function validateState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tasks)) {
    throw new TeamError('STATE_INVALID', 'the loaded task ledger is malformed')
  }
  if (raw.schemaVersion !== STATE_SCHEMA_VERSION) {
    throw new TeamError('STATE_INVALID', `the loaded task ledger has unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)}`)
  }
  if (!Number.isSafeInteger(raw.nextTaskNumber) || raw.nextTaskNumber < 1) raw.nextTaskNumber = 1
  for (const task of raw.tasks) {
    // Task ids are generated; this guard catches hand-edited or corrupt records.
    if (!task || typeof task.id !== 'string' || !/^T\d+$/.test(task.id)) {
      throw new TeamError('STATE_INVALID', 'state contains a task with an invalid id')
    }
    if (!Array.isArray(task.steps) || !Array.isArray(task.feedback) || !Array.isArray(task.history)) {
      throw new TeamError('STATE_INVALID', `task ${task.id} is malformed`)
    }
    if (!Number.isInteger(task.revision) || task.revision < 1) {
      throw new TeamError('STATE_INVALID', `task ${task.id} has an invalid revision`)
    }
  }
  return raw
}

function tailText(text, limit) {
  const value = String(text ?? '')
  if (value.length <= limit) return { text: value, truncated: false }
  const omitted = value.length - limit
  const marker = `[Earlier memory omitted (${omitted} chars). Showing the latest excerpt.]\n`
  if (limit <= marker.length) return { text: marker.slice(0, limit), truncated: true }
  const bodyLimit = limit - marker.length
  return {
    text: `${marker}${takeText(value, bodyLimit, true)}`,
    truncated: true,
  }
}

function filterMemoryForTask(text, keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) return text
  const lowered = keywords.map(keyword => String(keyword).toLowerCase())
  const header = []
  const matched = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line) || line.startsWith('>') || line.startsWith('Private long-term memory')) {
      header.push(line)
      continue
    }
    const lower = line.toLowerCase()
    if (lowered.some(keyword => lower.includes(keyword))) matched.push(line)
  }
  return [
    ...header,
    '',
    ...(matched.length > 0 ? matched : ['（没有命中任务 memory_filter 的岗位记忆条目；完整记忆仍在只读 handoff 文件中。）']),
  ].join('\n')
}

function boundedText(text, limit) {
  const value = String(text ?? '')
  if (value.length <= limit) return { text: value, truncated: false }
  if (limit <= 0) return { text: '', truncated: true }
  const marker = '\n...[truncated]'
  if (limit <= marker.length) return { text: takeText(value, limit), truncated: true }
  return { text: `${takeText(value, limit - marker.length)}${marker}`, truncated: true }
}

function takeText(value, limit, fromEnd = false) {
  const characters = Array.from(String(value ?? ''))
  const selected = []
  let usedUnits = 0
  const ordered = fromEnd ? characters.reverse() : characters
  for (const character of ordered) {
    if (usedUnits + character.length > limit) break
    selected.push(character)
    usedUnits += character.length
  }
  if (fromEnd) selected.reverse()
  return selected.join('')
}

function boundedSections(sections, maxChars) {
  const separatorsLength = sections.length + Math.max(0, sections.length - 1) * 2
  const headingsLength = sections.reduce((total, section) => total + section.heading.length, 0)
  const contentBudget = Math.max(0, maxChars - headingsLength - separatorsLength)
  const totalContentCap = sections.reduce((total, section) => total + section.maxChars, 0)
  const scale = totalContentCap === 0 ? 0 : Math.min(1, contentBudget / totalContentCap)

  return sections.map(section => {
    const sectionBudget = Math.floor(section.maxChars * scale)
    const content = boundedText(section.content, sectionBudget).text
    return `${section.heading}\n${content}`
  }).join('\n\n')
}

function memoryTerms(query) {
  return [...new Set(String(query ?? '').toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])]
}

function searchMemoryLines(content, query, maxResults, maxChars) {
  const terms = memoryTerms(query)
  if (terms.length === 0) {
    throw new TeamError('INVALID_ARGS', 'query must contain at least one searchable word')
  }
  const lines = String(content ?? '').split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'))
  const matches = lines.map((line, index) => {
    const normalized = line.toLocaleLowerCase()
    const score = terms.reduce((total, term) => total + (normalized.includes(term) ? 1 : 0), 0)
    return { line, index, score }
  }).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || b.index - a.index)
  const selected = matches.slice(0, maxResults)
  const results = []
  let usedChars = 0
  let truncated = matches.length > selected.length
  for (const item of selected) {
    const separatorChars = results.length > 0 ? 1 : 0
    const remaining = maxChars - usedChars - separatorChars
    if (remaining <= 0) {
      truncated = true
      break
    }
    const bounded = boundedText(item.line, remaining)
    results.push(bounded.text)
    usedChars += separatorChars + bounded.text.length
    truncated ||= bounded.truncated
    if (bounded.truncated) break
  }
  return { matches: matches.length, results, truncated }
}

export function employeeMemoryHeader(employee) {
  const roles = Array.isArray(employee.roles) && employee.roles.length > 0 ? employee.roles.join(', ') : 'none'
  return `# Employee memory — ${employee.name} (${employee.uid})\n\nPrivate long-term memory for this employee. Roles: ${roles}. Keep notes concise, factual, non-sensitive, and reusable. Do not store credentials, private user data, or raw model reasoning.\n\n`
}

function sanitizeWorkerName(roleId, taskId, attempt) {
  const short = ROLE_SHORT[roleId] ?? (roleId.replace(/[^a-z0-9]/g, '').slice(0, 6) || 'worker')
  const base = `${short}-${String(taskId).toLowerCase()}-${attempt}`.replace(/[^a-z0-9-]/g, '')
  // A claim must never reuse an old subagent name: DSH refuses duplicate names
  // and the PM would otherwise be stuck waking a stale session. The suffix is
  // both globally unique and traceable back to role/task/attempt.
  const unique = randomUUID().replace(/-/g, '').slice(0, 6)
  const head = base.slice(0, Math.max(1, 32 - unique.length - 1))
  let name = `${head}-${unique}`
  if (!/^[a-z]/.test(name)) name = `w-${name}`.slice(0, 32)
  return name
}

function roleDisplay(roleId, role) {
  return `${role.name}（${roleId}）`
}

function taskHandoff(config, task, memoryText = '', employee = null) {
  const sections = [
    '# Complete task handoff',
    `Task: ${task.id} — ${task.title}`,
    '',
    '## Objective', task.objective,
    '',
    '## Acceptance criteria', task.acceptance,
    '',
    '## Additional context and constraints', task.context || '无。',
    '',
    '## User decisions',
    ...(task.decisions ?? []).map(item => `- [${item.at}] ${item.question}\n  ${item.answer}`),
    '',
    '## Review feedback (newest first)',
    ...(task.feedback ?? []).slice().reverse().map(item => [
      `### ${item.fromRole} → ${item.toRole} (${item.kind}) · ${item.at}`,
      item.summary,
      item.evidence ? `Evidence: ${item.evidence}` : '',
    ].filter(Boolean).join('\n')),
    '',
    '## Latest passing results by step',
  ]
  for (let index = 0; index < task.steps.length; index++) {
    const result = taskResult(task, index)
    if (result?.outcome !== 'done') continue
    const roleId = task.steps[index]
    sections.push('', `### Step ${index + 1} · ${roleDisplay(roleId, config.roles[roleId])}${result.employeeUid ? ` · ${result.employeeName || result.employeeUid} (${result.employeeUid})` : ''}`,
      `Summary: ${result.summary}`,
      `Evidence: ${result.evidence || 'none'}`,
      `Risks: ${result.risks || 'none'}`)
  }
  sections.push('', '## Earlier unsuccessful attempts (historical, newest first)')
  for (const entry of (task.history ?? []).slice().reverse()) {
    if (!['changes', 'retry', 'blocked'].includes(entry.outcome)) continue
    sections.push('', `### ${entry.role} · ${entry.outcome} · ${entry.at}`,
      `Summary: ${entry.summary}`,
      `Evidence: ${entry.evidence || 'none'}`,
      `Risks: ${entry.risks || 'none'}`)
  }
  if (employee) {
    sections.push('', '## Employee',
      `- UID: ${employee.uid}`,
      `- Name: ${employee.name}`,
      `- Roles: ${employee.roles.join(', ')}`,
      `- Charter: ${employee.charter}`)
  }
  sections.push('', '## Private long-term memory for this employee', memoryText || '无。',
    'Memory policy: this is one ledger record per employee, not a file. Do not create, edit, or organize memory files or directories; update memory only through employee tools. Use employee documents for longer, classified, or shareable notes.')
  return sections.join('\n')
}

function employeeMailNeedsAttention(mail) {
  if (!mail || mail.wakePolicy === 'silent') return false
  return mail.requiresAck ? !mail.ackedAt : !mail.readAt
}

function employeeMailBlocksWork(mail) {
  if (!mail || mail.wakePolicy === 'silent') return false
  return (mail.requiresAck && !mail.ackedAt) || (mail.wakePolicy === 'immediate' && !mail.readAt)
}

function workPacket(config, task, root, memoryText, handoffPath, employee = null, mailLines = [], repoAccessLines = []) {
  const roleId = task.steps[task.currentIndex]
  const role = config.roles[roleId]
  const feedback = task.feedback.slice(-3).reverse()
  const decisions = (task.decisions ?? []).slice(-3).reverse()
  const memory = tailText(memoryText, config.settings.memoryExcerptChars)
  const reviewRole = roleId === 'tester' || roleId === 'auditor'
  const allowedOutcomes = reviewRole ? 'done | changes | blocked' : 'done | blocked'
  const isEmployeeSeat = task.active?.claimant === 'employee-seat'
  const taskToken = typeof task.active?.token === 'string' && task.active.token.trim() ? task.active.token.trim() : null
  const dispatchedWorkerToken = !isEmployeeSeat ? taskToken : null
  const mailboxCall = dispatchedWorkerToken
    ? 'superteam_mailbox(action="list", claim_token="<Task token>")'
    : 'superteam_mailbox(action="list")'
  const workerIdentityRule = dispatchedWorkerToken
    ? 'Identity rule for this PM-dispatched task worker: every superteam_mailbox, superteam_tools and superteam_documents call MUST include claim_token equal to the Task token shown at the top and bottom of this packet. Copy it exactly. Without it the call fails with TOOL_CALLER_UNKNOWN; this is an identity requirement, not a repository-permission error.'
    : 'You are an employee seat: your identity comes from the direct-chat binding; omit claim_token on superteam_mailbox, superteam_tools and superteam_documents.'
  const feedbackText = feedback.length === 0
    ? '无。'
    : feedback.map(item => {
      const evidence = item.evidence ? `\n  证据：${boundedText(item.evidence, 300).text}` : ''
      return `- [${item.at}] ${item.fromRole} → ${item.toRole} (${item.kind})：${boundedText(item.summary, 500).text}${evidence}`
    }).join('\n')
  const previousResults = []
  for (let i = task.currentIndex - 1; i >= Math.max(0, task.currentIndex - 3); i--) {
    const result = taskResult(task, i)
    if (!result || result.outcome !== 'done') continue
    const previousRoleId = task.steps[i]
    const previousRole = config.roles[previousRoleId]
    previousResults.push([
      `- ${roleDisplay(previousRoleId, previousRole)}: ${boundedText(result.summary, 700).text}`,
      result.evidence ? `  证据：${boundedText(result.evidence, 800).text}` : '',
      result.risks ? `  风险/后续：${boundedText(result.risks, 400).text}` : '',
    ].filter(Boolean).join('\n'))
  }
  const previousResultsText = previousResults.length === 0 ? '无。' : previousResults.join('\n')
  const decisionText = decisions.length === 0
    ? '无。'
    : decisions.map(item => `- [${item.at}] 问：${boundedText(item.question, 350).text}\n  用户答复：${boundedText(item.answer, 350).text}`).join('\n')
  const writeScopes = task.write_scopes?.length ? task.write_scopes.join(', ') : '未指定；仍须遵循项目规则'
  const budgetLines = task.budget ? [
    '## Worker budget',
    task.budget.max_steps !== undefined ? `- Soft step budget: ${task.budget.max_steps} model/tool steps.` : '',
    task.budget.soft_minutes !== undefined ? `- Soft time budget: ${task.budget.soft_minutes} minutes.` : '',
    task.budget.max_output_chars !== undefined ? `- Keep the final report concise; target at most ${task.budget.max_output_chars} characters.` : '',
    '- Budgets are for stopping expansion, not lowering acceptance. When you reach a budget, stop new exploration and deliver with current real evidence; if acceptance cannot be met, report OUTCOME: blocked/retry with exact missing checks instead of looping.',
    '',
  ].filter(Boolean) : []
  const roleHint = reviewRole
    ? '你是独立的评审/验证岗位。不要直接修复实现；必须基于真实产物、命令输出或测试结果判断。若验收不通过，使用 OUTCOME: changes 并在 SUMMARY / EVIDENCE 中写出可复现的问题。'
    : roleId === 'developer'
      ? '你只负责实现当前任务。不要修改验收标准；不要为了让结果通过而删改测试或伪造验证。实现完成后给出改动清单和真实自测结果。'
      : roleId === 'planner'
        ? '你只负责产出执行方案、验收标准和风险说明。不要直接写业务实现。'
        : '你只完成当前指派的步骤，不扩大范围。'

  const prefix = [
    '# Superteam work packet',
    '',
    `- Task: ${task.id} — ${task.title}`,
    ...(dispatchedWorkerToken ? [`- Task token (pass as claim_token to superteam_mailbox / superteam_tools / superteam_documents): ${dispatchedWorkerToken}`] : []),
    `- Repositories: ${(task.repo_ids?.length ? task.repo_ids : [task.repo_id ?? DEFAULT_REPO_ID]).join(', ')}`,
    ...(repoAccessLines.length > 0 ? repoAccessLines : []),
    `- Role: ${roleDisplay(roleId, role)}`,
    ...(employee ? [`- Employee: ${employee.name} (${employee.uid})`, `- Employee roles: ${employee.roles.join(', ')}`] : []),
    `- Step: ${task.currentIndex + 1}/${task.steps.length}`,
    `- Attempt: ${task.failures + 1}`,
    `- Priority: ${task.priority}`,
    `- Ticket type: ${task.type ?? 'task'}`,
    ...(task.severity ? [`- Severity: ${task.severity}`] : []),
    ...(Array.isArray(task.labels) && task.labels.length > 0 ? [`- Labels: ${task.labels.join(', ')}`] : []),
    ...(task.parent_id ? [`- Parent ticket: ${task.parent_id}`] : []),
    ...(Array.isArray(task.relations) && task.relations.length > 0
      ? [`- Relations: ${task.relations.map(relation => `${relation.type}:${relation.task_id}`).join(', ')}`]
      : []),
    `- Workspace: ${root}`,
    '',
    ...(Array.isArray(mailLines) && mailLines.length > 0
      ? [
          '## Mailbox and shared tools',
          `Before starting work, call ${mailboxCall}, read and ack each mail that needs processing; only include memory_note on ack when you judge the information is worth remembering. Process mail first; do not ignore requires_ack mail.`,
          `To use a shared tool, call superteam_tools(action="list"${dispatchedWorkerToken ? ', claim_token="<Task token>"' : ''}) on demand (no tool catalog is injected here). Tools include kind=script and kind=pipeline (a pipeline step may call a script or another pipeline). Use a matching granted tool by default; if you choose not to use one, state why in SUMMARY. A PM-dispatched task worker must pass claim_token equal to the Task token at the top and end of this packet on every superteam_mailbox, superteam_tools and superteam_documents call. If you use one, include its run_id (and for pipelines, the step tool run_ids) in EVIDENCE.`,
          workerIdentityRule,
          ...mailLines,
          '',
        ]
      : [
          '## Mailbox and shared tools',
          'No unread mail currently requires processing.',
          `To use a shared tool, call superteam_tools(action="list"${dispatchedWorkerToken ? ', claim_token="<Task token>"' : ''}) on demand (no tool catalog is injected here). Tools include kind=script and kind=pipeline (a pipeline step may call a script or another pipeline). Use a matching granted tool by default; if you choose not to use one, state why in SUMMARY. A PM-dispatched task worker must pass claim_token equal to the Task token at the top and end of this packet on every superteam_mailbox, superteam_tools and superteam_documents call. If you use one, include its run_id (and for pipelines, the step tool run_ids) in EVIDENCE.`,
          workerIdentityRule,
          '',
        ]),
    '## Objective',
    task.objective,
    '',
    '## Acceptance criteria',
    task.acceptance,
    '',
    '## Additional context and constraints',
    task.context || '无。',
    '',
    '## Write scope (locked while this task is active)',
    writeScopes,
    '',
    '## Employee charter',
    employee?.charter ?? '',
    '',
    ...budgetLines,
    '## Complete supporting context',
    `Read-only handoff file: ${handoffPath}`,
    'The file contains complete user decisions, review feedback, all passing step results and this role memory. The excerpts below may omit content. Before working, read the complete decisions and relevant feedback/results from this file, especially any section marked truncated. Use file-read tools with line ranges for long sections. Never infer omitted requirements or evidence. If the file cannot be read, report OUTCOME: blocked.',
    '',
  ].join('\n')
  const suffix = [
    '',
    '## Rules for this assignment',
    `- ${roleHint}`,
    '- Long-term memory is one ledger record per employee, not a file. Never create or edit memory files or directories; memory is updated only through employee tools. Use superteam_documents for longer, classified, or shareable notes.',
    '- Complete only this assignment. Do not create, claim, complete, or otherwise manage team tasks; the PM owns the ledger.',
    '- Do not talk to the human directly or ask them questions. If human input is needed, finish with OUTCOME: blocked and explain exactly what is needed.',
    '',
    '## Required final response format',
    `OUTCOME: ${allowedOutcomes}`,
    'SUMMARY: what you did, or exactly why you could not proceed',
    'EVIDENCE: real files, commands, test results, or review findings (write "none" if there is none)',
    'RISKS: remaining risks or follow-ups (write "none" if there is none)',
    'MEMORY: required line. At most 1-2 durable, non-sensitive lessons for this employee\'s future work, or "none". The PM passes this line verbatim to the employee\'s long-term memory; do not put task logs or secrets here.',
    '',
    'The PM parses these labels. Use the labels exactly, each on its own line, and do not hide failed checks.',
  ].join('\n')
  const sections = [
    { heading: '## Private long-term memory for this employee', content: memory.text, maxChars: config.settings.memoryExcerptChars },
    { heading: '## Decisions already made by the user', content: decisionText, maxChars: 900 },
    { heading: '## Feedback from earlier steps (newest first)', content: feedbackText, maxChars: 1200 },
    { heading: '## Results from earlier steps', content: previousResultsText, maxChars: 1800 },
  ]
  const details = boundedSections(sections, MAX_SUPPORTING_CONTEXT_CHARS)
  return `${prefix}\n${details}\n${suffix}`
}

function deliveryPacket(config, task, handoffPath) {
  const prefix = [
    '# Superteam delivery packet',
    '',
    `Task: ${task.id} — ${task.title}`,
    `Goal: ${config.project.goal || '（未指定总目标）'}`,
    '',
    '## Objective', task.objective,
    '',
    '## Acceptance criteria', task.acceptance,
    '',
    '## Additional context and constraints', task.context || '无。',
    '',
    `Read-only complete handoff file: ${handoffPath}`,
    'Before composing the delivery report, read the complete user decisions, passing results, evidence and risks in this file. The following excerpts are navigation aids. Use file-read tools with line ranges when needed. If evidence is unavailable, state the gap.',
    '',
    'You are the PM. Compose the final user-facing delivery report now. It must briefly state the outcome, the delivered changes/artifacts, the verification evidence, remaining risks, and anything the user must do next. Use the user\'s language.',
    '',
    'Do not claim success beyond the evidence below. If important verification is missing, say so. After composing the report, call superteam_deliver with this task token and the full report (and an optional memory_note for a durable PM lesson), then send that report to the user as your final answer.',
    '',
    '## Results of the latest passing steps',
  ].join('\n')
  const details = []
  for (let i = task.steps.length - 1; i >= 0; i--) {
    const roleId = task.steps[i]
    const role = config.roles[roleId]
    const result = task.results?.[String(i)]
    if (!result || result.outcome !== 'done') continue
    details.push('', `### ${roleDisplay(roleId, role)}${result.employeeName ? ` · ${result.employeeName}` : ''}`, `Summary: ${boundedText(result.summary, 900).text}`)
    if (result.evidence) details.push(`Evidence: ${boundedText(result.evidence, 900).text}`)
    if (result.risks) details.push(`Risks: ${boundedText(result.risks, 400).text}`)
  }
  if ((task.feedback ?? []).length > 0) {
    details.push('', '## Earlier review feedback (newest first)')
    for (const item of task.feedback.slice(-3).reverse()) {
      details.push(`- [${item.at}] ${item.fromRole} → ${item.toRole} (${item.kind}): ${boundedText(item.summary, 500).text}${item.evidence ? ` | evidence: ${boundedText(item.evidence, 300).text}` : ''}`)
    }
  }
  if ((task.decisions ?? []).length > 0) {
    details.push('', '## User decisions')
    for (const item of task.decisions.slice(-3).reverse()) {
      details.push(`- ${boundedText(item.question, 300).text} => ${boundedText(item.answer, 300).text}`)
    }
  }
  const suffix = `\n\nTask token: ${task.active.token}`
  return `${prefix}\n${boundedText(details.join('\n'), MAX_SUPPORTING_CONTEXT_CHARS).text}${suffix}`
}

function sortReady(tasks) {
  return [...tasks].sort((a, b) => {
    const kindRank = (t) => t.kind === 'delivery' ? 0 : 1
    const diffKind = kindRank(a) - kindRank(b)
    if (diffKind !== 0) return diffKind
    const diffPriority = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1)
    if (diffPriority !== 0) return diffPriority
    return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))
  })
}

function taskResult(task, index) {
  return task.results?.[String(index)]
}

function clearResultsFrom(task, startIndex) {
  if (!task.results) task.results = {}
  clearResultsMapFrom(task.results, startIndex)
}

function clearResultsMapFrom(results, startIndex) {
  for (const key of Object.keys(results)) {
    if (Number(key) >= startIndex) delete results[key]
  }
}

export function reworkTargetForChanges(steps, index) {
  let target = index
  for (let i = index - 1; i >= 0; i--) {
    if (steps[i] === 'developer') {
      target = i
      break
    }
  }
  if (target === index && index > 0) target = index - 1
  return target
}

export function reworkTargetForIntegration(steps, index) {
  for (let i = index; i >= 0; i -= 1) {
    if (steps[i] === 'developer') return i
  }
  return index > 0 ? index - 1 : index
}

export function rebuildTaskResults(task) {
  const results = {}
  for (const entry of task.history ?? []) {
    if (!entry || entry.index === null || entry.index === undefined) continue
    const index = Number(entry.index)
    if (!Number.isInteger(index)) continue
    if (entry.outcome === 'done') {
      results[String(index)] = {
        outcome: 'done',
        role: entry.role,
        employeeUid: entry.employee_uid ?? entry.employeeUid ?? null,
        employeeName: entry.employee_name ?? entry.employeeName ?? null,
        summary: entry.summary,
        evidence: entry.evidence,
        risks: entry.risks,
        at: entry.at,
      }
    }
    if (entry.outcome === 'changes') {
      clearResultsMapFrom(results, Number.isInteger(entry.rework_target) ? entry.rework_target : reworkTargetForChanges(task.steps, index))
    }
    if (entry.integration_failed) {
      clearResultsMapFrom(results, Number.isInteger(entry.rework_target) ? entry.rework_target : reworkTargetForIntegration(task.steps, index))
    }
  }
  task.results = results
  return results
}

export function taskForStorage(task) {
  const { history, results, schemaVersion, ...meta } = task
  return { schemaVersion: TASK_SCHEMA_VERSION, ...meta }
}

export function historyText(history) {
  const list = Array.isArray(history) ? history : []
  return list.length === 0 ? '' : `${list.map(entry => JSON.stringify(entry)).join('\n')}\n`
}

export function fileStamp(value) {
  const text = String(value ?? nowIso())
  const safe = text.replace(/[^0-9A-Za-z._-]/g, '-').replace(/-+/g, '-')
  return safe || 'unknown-time'
}

function hasDependencyCycle(tasks, taskId, dependsOn) {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const seen = new Set()
  const stack = [...dependsOn]
  while (stack.length > 0) {
    const dependencyId = stack.pop()
    if (dependencyId === taskId) return true
    if (seen.has(dependencyId)) continue
    seen.add(dependencyId)
    for (const next of byId.get(dependencyId)?.depends_on ?? []) stack.push(next)
  }
  return false
}

function countChars(text) {
  return text.length
}

function normalizeDocumentLabel(value, field, max) {
  if (typeof value !== 'string') throw new TeamError('INVALID_ARGS', `${field} must be a string`)
  const label = value.replace(/\s+/g, ' ').trim()
  if (!label) throw new TeamError('INVALID_ARGS', `${field} must not be empty`)
  if (label.length > max) throw new TeamError('INVALID_ARGS', `${field} is longer than ${max} characters`)
  return label
}

function documentKey(label) {
  return String(label ?? '').trim().normalize('NFKC').toLowerCase()
}

function normalizeDocumentContent(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new TeamError('INVALID_ARGS', 'content must be a string')
  if (value.length > MAX_DOCUMENT_CONTENT_CHARS) {
    throw new TeamError('DOCUMENT_TOO_LARGE', `content is ${value.length} characters; the limit is ${MAX_DOCUMENT_CONTENT_CHARS}`)
  }
  return value
}

function normalizeDocumentPageNumber(value, field, fallback, { minimum = 0, maximum = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new TeamError('INVALID_ARGS', `${field} must be an integer between ${minimum} and ${maximum}`)
  }
  return number
}

function normalizeOptionalFolderId(value) {
  if (value === undefined || value === null || value === '') return ''
  return assertString(value, 'folder_id', { max: 64 })
}

function documentFolderPath(foldersById, folderId) {
  const path = []
  const seen = new Set()
  let current = foldersById.get(folderId)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift({ id: current.id, name: current.name })
    current = current.parentFolderId ? foldersById.get(current.parentFolderId) : null
  }
  return path
}

function documentFolderDepth(foldersById, folderId) {
  return documentFolderPath(foldersById, folderId).length
}

function documentFolderSubtreeHeight(foldersById, folderId) {
  let height = 1
  for (const folder of foldersById.values()) {
    if (folder.parentFolderId === folderId) {
      height = Math.max(height, 1 + documentFolderSubtreeHeight(foldersById, folder.id))
    }
  }
  return height
}

function documentFolderIsWithin(foldersById, candidateId, ancestorId) {
  const seen = new Set()
  let current = foldersById.get(candidateId)
  while (current && !seen.has(current.id)) {
    if (current.id === ancestorId) return true
    seen.add(current.id)
    current = current.parentFolderId ? foldersById.get(current.parentFolderId) : null
  }
  return false
}

function groupDocumentShares(shares) {
  const grouped = new Map()
  for (const share of shares ?? []) {
    const list = grouped.get(share.documentId) ?? []
    list.push(share)
    grouped.set(share.documentId, list)
  }
  return grouped
}

export function createDefaultConfig(projectName) {
  return makeDefaultConfig(projectName)
}

export class TeamStore {
  constructor(root, options = {}) {
    this.root = path.resolve(root)
    this.dir = path.join(this.root, TEAM_DIR)
    this.configFile = path.join(this.dir, 'config.json')
    this.stateFile = path.join(this.dir, 'state.json')
    this.officeFile = path.join(this.dir, 'office.json')
    this.eventsDir = path.join(this.dir, 'events')
    this.boardFile = path.join(this.dir, 'BOARD.md')
    this.rolesDir = path.join(this.dir, 'roles')
    this.deliveriesDir = path.join(this.dir, 'deliveries')
    this.tasksDir = path.join(this.dir, 'tasks')
    this.materialsDir = path.join(this.dir, 'materials')
    this.mergeQueueDir = path.join(this.dir, 'merge-queue')
    this.versionsDir = path.join(this.dir, 'versions')
    this.iterationDir = path.join(this.dir, 'iteration')
    this.iterationStateFile = path.join(this.iterationDir, 'state.json')
    this.indexDir = path.join(this.dir, 'index')
    this.roleSessionsFile = path.join(this.indexDir, 'role-sessions.json')
    this.memoryOrganizedFile = path.join(this.indexDir, 'memory-organized.json')
    this.taskViewsFile = path.join(this.dir, 'task-views.json')
    this.ticketFieldsFile = path.join(this.dir, 'ticket-fields.json')
    this.sharedViewsFile = options.sharedViewsFile
      ? path.resolve(options.sharedViewsFile)
      : defaultSharedViewsFile()
    this.ledger = new SqliteLedger(this.root)
  }

  async _lock(fn) {
    try {
      return await withRootLock(this.root, fn)
    } catch (error) {
      STATE_CACHE.delete(this.root)
      throw error
    }
  }

  _assertTaskRevision(task, expectedRevision) {
    if (expectedRevision === undefined || expectedRevision === null) return
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
      throw new TeamError('INVALID_ARGS', 'expected_revision must be a non-negative integer')
    }
    if (task.revision !== expectedRevision) {
      throw new TeamError(
        'TASK_STALE_REVISION',
        `task ${task.id} is at revision ${task.revision}, not ${expectedRevision}; re-read the task and retry with the current revision`,
      )
    }
  }

  async _writeFileAtomic(file, content) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
    await fs.writeFile(tmp, content, 'utf8')
    await fs.rename(tmp, file)
  }

  async _writeJson(file, value) {
    await this._writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`)
  }

  async _readJson(file, missingValue) {
    try {
      const text = await fs.readFile(file, 'utf8')
      return JSON.parse(text)
    } catch (error) {
      if (error?.code === 'ENOENT') return missingValue()
      if (error instanceof SyntaxError) throw new TeamError('JSON_INVALID', `${path.relative(this.root, file)} contains invalid JSON: ${error.message}`)
      throw new TeamError('FILE_READ_FAILED', `cannot read ${path.relative(this.root, file)}: ${error.message}`)
    }
  }

  _taskDir(taskId) {
    return path.join(this.tasksDir, taskId)
  }

  _taskFile(taskId) {
    return path.join(this._taskDir(taskId), 'task.json')
  }

  _taskHistoryFile(taskId) {
    return path.join(this._taskDir(taskId), 'history.jsonl')
  }

  _taskCommentsFile(taskId) {
    return path.join(this._taskDir(taskId), 'comments.jsonl')
  }

  async _writeTaskArtifact(taskId, name, content) {
    const safeName = String(name ?? 'artifact').replace(/[^0-9A-Za-z._-]/g, '-').replace(/-+/g, '-') || 'artifact'
    const file = path.join(this._taskDir(taskId), 'artifacts', safeName)
    const text = String(content ?? '')
    await this._writeFileAtomic(file, text)
    return {
      path: path.relative(this.root, file).split(path.sep).join('/'),
      bytes: Buffer.byteLength(text, 'utf8'),
    }
  }

  async _readTaskHistoryUnsafe(taskId) {
    const task = await this.ledger.readTask(taskId)
    return task?.history ?? []
  }

  async _readTaskCommentsUnsafe(taskId) {
    return this.ledger.readTaskComments(taskId)
  }

  async _appendTaskCommentUnsafe(taskId, entry) {
    await this.ledger.appendTaskComment(taskId, entry)
  }

  async _readTaskUnsafe(taskId) {
    const raw = await this.ledger.readTask(taskId)
    if (!raw) throw new TeamError('TASK_INVALID', `task ${taskId} is missing from the ledger`)
    return this._normalizeTaskRecord(raw, taskId)
  }

  _normalizeTaskRecord(raw, taskId) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || raw.schemaVersion !== TASK_SCHEMA_VERSION || raw.id !== taskId
      || !Number.isInteger(raw.revision) || raw.revision < 1) {
      throw new TeamError('TASK_INVALID', `task ${taskId} in the SQLite ledger is malformed or has an unsupported schemaVersion`)
    }
    const { schemaVersion, ...task } = raw
    task.version_id = typeof task.version_id === 'string' && task.version_id.trim() ? task.version_id.trim() : null
    task.version_gate = task.version_gate === true
    task.exclusive_scopes = Array.isArray(task.exclusive_scopes)
      ? [...new Set(task.exclusive_scopes.filter(scope => typeof scope === 'string' && scope.trim()).map(scope => scope.trim()))].slice(0, MAX_EXCLUSIVE_SCOPES)
      : []
    const failureStats = task.failureStats && typeof task.failureStats === 'object' ? task.failureStats : {}
    task.failureStats = {
      consecutive: Number.isInteger(failureStats.consecutive) && failureStats.consecutive >= 0
        ? failureStats.consecutive
        : (Number.isInteger(task.failures) && task.failures > 0 ? task.failures : 0),
      total: Number.isInteger(failureStats.total) && failureStats.total >= 0
        ? failureStats.total
        : (Number.isInteger(task.failures) && task.failures > 0 ? task.failures : 0),
    }
    task.prework = Array.isArray(task.prework)
      ? task.prework.filter(entry => entry && typeof entry === 'object' && !Array.isArray(entry)).slice(-MAX_PREWORK_ENTRIES)
      : []
    task.repo_id = typeof task.repo_id === 'string' && task.repo_id.trim() ? task.repo_id.trim() : DEFAULT_REPO_ID
    task.repo_ids = Array.isArray(task.repo_ids)
      ? [...new Set(task.repo_ids.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))]
      : []
    if (task.repo_ids.length === 0) task.repo_ids = [task.repo_id]
    else if (!task.repo_ids.includes(task.repo_id)) task.repo_ids.unshift(task.repo_id)
    task.type = typeof task.type === 'string' && task.type.trim() ? task.type.trim() : 'task'
    task.reporter_role = typeof task.reporter_role === 'string' && task.reporter_role.trim() ? task.reporter_role.trim() : 'pm'
    task.assignee_role = typeof task.assignee_role === 'string' && task.assignee_role.trim()
      ? task.assignee_role.trim()
      : (task.steps?.[task.currentIndex] ?? task.steps?.[0] ?? null)
    task.reporter_employee_uid = typeof task.reporter_employee_uid === 'string' && task.reporter_employee_uid.trim()
      ? task.reporter_employee_uid.trim()
      : null
    const stepCount = Array.isArray(task.steps) ? task.steps.length : 0
    const rawStepAssignees = Array.isArray(task.step_assignees) ? task.step_assignees : []
    task.step_assignees = Array.from({ length: stepCount }, (_, index) => {
      const value = rawStepAssignees[index]
      return typeof value === 'string' && value.trim() ? value.trim() : null
    })
    task.assignee_employee_uid = typeof task.assignee_employee_uid === 'string' && task.assignee_employee_uid.trim()
      ? task.assignee_employee_uid.trim()
      : (task.step_assignees[task.currentIndex] ?? null)
    task.co_assignee_roles = Array.isArray(task.co_assignee_roles)
      ? [...new Set(task.co_assignee_roles
          .filter(roleId => typeof roleId === 'string' && roleId.trim())
          .map(roleId => roleId.trim()))].slice(0, MAX_CO_ASSIGNEES)
      : []
    task.severity = TASK_SEVERITIES.includes(task.severity) ? task.severity : null
    task.labels = Array.isArray(task.labels)
      ? [...new Set(task.labels.filter(label => typeof label === 'string' && label.trim()).map(label => label.trim()))].slice(0, 20)
      : []
    task.parent_id = typeof task.parent_id === 'string' && task.parent_id.trim() ? task.parent_id.trim() : null
    task.relations = Array.isArray(task.relations)
      ? task.relations
        .filter(relation => relation && typeof relation === 'object'
          && TICKET_RELATION_TYPES.includes(relation.type)
          && typeof relation.task_id === 'string')
        .map(relation => ({ type: relation.type, task_id: relation.task_id }))
      : []
    task.resolution = TICKET_RESOLUTIONS.includes(task.resolution)
      ? task.resolution
      : (task.status === 'delivered' ? 'completed' : task.status === 'cancelled' ? 'cancelled' : null)
    task.closed_by = typeof task.closed_by === 'string' && task.closed_by ? task.closed_by : null
    task.closed_gate = task.closed_gate && typeof task.closed_gate === 'object' && !Array.isArray(task.closed_gate)
      ? { ...task.closed_gate }
      : null
    task.history = Array.isArray(task.history) ? task.history : []
    rebuildTaskResults(task)
    return task
  }

  async _readStateUnsafe() {
    if (await fileExists(this.stateFile)) {
      throw new TeamError(
        'STORAGE_MIGRATION_REQUIRED',
        '.super-team/state.json is a legacy v1 ledger. This version uses the SQLite ledger; migrate the old JSON ledger before using the team.',
      )
    }
    const dataVersion = ledgerDataVersion(this.root)
    const cached = STATE_CACHE.get(this.root)
    if (cached && cached.version === dataVersion) return cached.state
    const state = makeDefaultState()
    for (const raw of await this.ledger.readAllTasks()) {
      state.tasks.push(this._normalizeTaskRecord(raw, raw.id))
    }
    validateState(state)
    state.nextTaskNumber = state.tasks.reduce((max, task) => Math.max(max, Number(task.id.slice(1))), 0) + 1
    state.updatedAt = state.tasks.reduce((latest, task) => {
      const at = String(task.updatedAt ?? '')
      return at > latest ? at : latest
    }, '') || nowIso()
    const snapshot = new Map()
    for (const task of state.tasks) {
      snapshot.set(task.id, {
        metaText: `${JSON.stringify(taskForStorage(task), null, 2)}\n`,
        historyText: historyText(task.history),
      })
    }
    STATE_SNAPSHOTS.set(state, snapshot)
    STATE_CACHE.set(this.root, { version: dataVersion, state })
    return state
  }

  _employee(config, employees, uid) {
    const employee = employees.find(item => item.uid === uid)
    if (!employee) throw new TeamError('UNKNOWN_EMPLOYEE', `unknown employee ${JSON.stringify(uid)}; available employees: ${employees.map(item => `${item.uid} ${item.name}`).join(', ')}`)
    for (const roleId of employee.roles) {
      if (!config.roles[roleId]) {
        throw new TeamError('EMPLOYEE_INVALID', `employee ${employee.uid} ${employee.name} references unknown role ${JSON.stringify(roleId)}`)
      }
    }
    return employee
  }

  _resolveEmployeeTarget(config, employees, office, rawUid, field = 'employee_uid') {
    if (rawUid === undefined || rawUid === null || rawUid === '') {
      const primary = this._primaryPmUid(employees, office)
      if (!primary) throw new TeamError('EMPLOYEE_REQUIRED', `${field} is required when this project has no primary PM employee`)
      return this._employee(config, employees, primary)
    }
    const uid = assertString(rawUid, field, { max: 32 })
    return this._employee(config, employees, uid)
  }

  _employeeForRole(config, employees, uid, roleId, { requireEnabled = true, field = 'employee_uid' } = {}) {
    const employee = this._employee(config, employees, uid)
    if (!employee.roles.includes(roleId)) {
      throw new TeamError('EMPLOYEE_ROLE_MISMATCH', `${field} ${uid} (${employee.name}) does not hold role ${roleId}`)
    }
    if (requireEnabled && !employee.enabled) {
      throw new TeamError('EMPLOYEE_DISABLED', `employee ${uid} (${employee.name}) is disabled`)
    }
    return employee
  }

  _normalizeStepAssignees(config, employees, raw, steps, existing = null) {
    const count = Array.isArray(steps) ? steps.length : 0
    if (raw === undefined) {
      return Array.from({ length: count }, (_, index) => {
        const value = Array.isArray(existing) ? existing[index] : null
        return typeof value === 'string' && value.trim() ? value.trim() : null
      })
    }
    if (raw === null) return Array.from({ length: count }, () => null)
    if (!Array.isArray(raw)) {
      throw new TeamError('INVALID_ARGS', 'step_assignees must be an array aligned with steps, with an employee UID or null for each step')
    }
    if (raw.length !== count) {
      throw new TeamError('INVALID_ARGS', `step_assignees must contain exactly ${count} entries, one per step`)
    }
    return raw.map((value, index) => {
      if (value === null || value === undefined || value === '') return null
      if (typeof value !== 'string' || !value.trim()) {
        throw new TeamError('INVALID_ARGS', `step_assignees[${index}] must be an employee UID or null`)
      }
      const uid = value.trim()
      this._employeeForRole(config, employees, uid, steps[index], { field: `step_assignees[${index}]` })
      return uid
    })
  }

  _primaryPmUid(employees, office) {
    if (typeof office?.pmEmployeeUid === 'string' && employees.some(employee => employee.uid === office.pmEmployeeUid && employee.roles.includes('pm'))) {
      return office.pmEmployeeUid
    }
    return employees.find(employee => employee.enabled && employee.roles.includes('pm'))?.uid ?? null
  }

  _employeeRoleNames(employee, config) {
    return employee.roles.map(roleId => config.roles[roleId]?.name ?? roleId)
  }

  _employeeDisplayName(employee, config) {
    const roleNames = this._employeeRoleNames(employee, config)
    return [roleNames.join(' / '), employee.name].filter(Boolean).join(' · ')
  }

  _publicEmployee(employee, config, office = null) {
    return {
      uid: employee.uid,
      name: employee.name,
      roles: [...employee.roles],
      role_names: this._employeeRoleNames(employee, config),
      charter: employee.charter,
      model: employee.model ? { ...employee.model } : null,
      wake: { ...employee.wake },
      dispatch_via_chat: employee.dispatch_via_chat === true,
      enabled: employee.enabled,
      is_primary_pm: Boolean(employee.roles.includes('pm') && employee.uid === this._primaryPmUid([employee], office)),
      created_at: employee.createdAt,
      updated_at: employee.updatedAt,
    }
  }

  _memoryHeader(employee) {
    return employeeMemoryHeader(employee)
  }

  async _readEmployeeMemory(uid) {
    return (await this.ledger.readEmployeeMemory(uid))?.content ?? ''
  }

  async _appendEmployeeMemory(uid, content, taskId) {
    const text = String(content ?? '').trim()
    if (!text || NO_VALUE_RE.test(text)) return false
    if (text.length > MAX_MEMORY_NOTE_CHARS) {
      throw new TeamError('MEMORY_NOTE_TOO_LONG', `memory note is ${text.length} chars; keep it under ${MAX_MEMORY_NOTE_CHARS} chars`)
    }
    const flat = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n  ')
    const stamp = nowIso()
    const line = `- [${stamp}]${taskId ? ` [${taskId}]` : ''} ${flat}\n`
    await this.ledger.appendEmployeeMemory(uid, line)
    try {
      const rawConfig = await this._readJson(this.configFile, () => null)
      if (rawConfig) {
        const config = normalizeConfig(rawConfig, path.basename(this.root))
        await this._pruneEmployeeMemoryUnsafe(uid, config, taskId)
      }
    } catch {
      // Auto-forgetting must never lose the note that was just appended.
    }
    return true
  }

  async _pruneEmployeeMemoryUnsafe(uid, config, taskId = null) {
    const before = await this._readEmployeeMemory(uid)
    const blocks = memoryBlocks(before)
    const entries = []
    for (const [index, block] of blocks.entries()) {
      if (block.type !== 'entry') continue
      const match = /^- \[([^\]]+)\]/.exec(block.lines[0])
      const timestamp = match ? Date.parse(match[1]) : NaN
      if (!Number.isFinite(timestamp)) continue
      entries.push({ index, timestamp })
    }
    const retentionDays = config.settings.memoryRetentionDays ?? 90
    const cutoff = retentionDays > 0 ? Date.now() - retentionDays * 86400000 : null
    const expired = new Set(cutoff === null ? [] : entries.filter(entry => entry.timestamp < cutoff).map(entry => entry.index))
    const remaining = entries.filter(entry => !expired.has(entry.index))
    const overflow = new Set()
    const maxEntries = config.settings.memoryMaxEntries ?? 40
    if (remaining.length > maxEntries) {
      const keepTarget = Math.max(1, Math.floor(maxEntries * 0.8))
      const sorted = [...remaining].sort((left, right) => left.timestamp - right.timestamp || left.index - right.index)
      for (const entry of sorted.slice(0, remaining.length - keepTarget)) overflow.add(entry.index)
    }
    const drop = new Set([...expired, ...overflow])
    if (drop.size === 0) return { forgotten: 0, expired: 0, overflow: 0 }
    const nextContent = blocks.filter((_, index) => !drop.has(index)).map(block => block.lines.join('\n')).join('\n')
    await this.ledger.replaceEmployeeMemory(uid, nextContent, { historyLimit: MEMORY_HISTORY_LIMIT, organized: false })
    await this._appendEvent({
      event: 'employee_memory_forgotten',
      employeeUid: uid,
      taskId,
      reason: 'auto',
      forgotten: drop.size,
      expired: expired.size,
      overflow: overflow.size,
      charsBefore: countChars(before),
      charsAfter: countChars(nextContent),
    })
    return { forgotten: drop.size, expired: expired.size, overflow: overflow.size }
  }

  async _ensureEmployeesUnsafe(config, { roleIds = null, onlyIfEmpty = false, seeds = {}, notifyJoined = false, office = null } = {}) {
    const employees = await this.ledger.readAllEmployees()
    if (onlyIfEmpty && employees.length > 0) return { employees, created: false }
    const used = employeeNamesInUse(employees)
    let created = false
    const targetRoleIds = roleIds ? roleIds.filter(roleId => config.roles[roleId]) : Object.keys(config.roles)
    for (const roleId of targetRoleIds) {
      const role = config.roles[roleId]
      if (employees.some(employee => employee.roles.includes(roleId))) continue
      const seed = seeds[roleId] && typeof seeds[roleId] === 'object' ? seeds[roleId] : {}
      const name = generateEmployeeName(used)
      used.add(employeeNameKey(name))
      const employee = await this.ledger.createEmployee({
        name,
        roles: [roleId],
        charter: typeof seed.charter === 'string' && seed.charter.trim()
          ? seed.charter.trim()
          : (DEFAULT_ROLE_DEFS[roleId]?.charter ?? `承担「${role.name}」岗位职责，对交付结果负责。`),
        model: seed.model ?? null,
        wake: { enabled: false, every_minutes: DEFAULT_ROLE_WAKE_MINUTES },
        enabled: true,
      }, {
        memoryContent: (uid) => this._memoryHeader({ uid, name, roles: [roleId] }),
      })
      employees.push(employee)
      if (notifyJoined) await this._notifyEmployeeJoinedUnsafe(employee, config, office, employees)
      created = true
    }
    return { employees, created }
  }

  async _prepareWorkPacket(config, task) {
    const roleId = task.steps[task.currentIndex]
    const employee = await this.ledger.readEmployee(task.active?.employeeUid)
    if (!employee) throw new TeamError('EMPLOYEE_NOT_FOUND', `task ${task.id} is not assigned to an existing employee`)
    const memoryText = await this._readEmployeeMemory(employee.uid)
    const memoryForPacket = filterMemoryForTask(memoryText, task.memory_filter)
    const stem = `${task.active.workerName}-s${task.currentIndex + 1}-${randomUUID()}`
    const handoffPath = path.join(this.dir, 'handoffs', task.id, `${stem}.context.md`)
    const promptPath = path.join(this.dir, 'handoffs', task.id, `${stem}.prompt.md`)
    const mailLines = await this._pendingMailLinesForEmployeeUnsafe(employee.uid)
    const repos = this._repos(config)
    const repoAccessLines = this._taskRepoIds(task).map(repoId => {
      const repo = repos.find(item => item.id === repoId)
      const level = repo ? repoLevelForRoles(repo.access, config.roles, employee.roles) : 'none'
      return `- Repository access: ${repoId} = ${level} (read-only roles may read but must not write; write roles may change files; never read or write a repository with level none)`
    })
    let instruction = workPacket(config, task, this.root, memoryForPacket, handoffPath, employee, mailLines, repoAccessLines)
    const taskWorktrees = [task.worktree, ...(task.extra_worktrees ?? [])].filter(Boolean)
    if (taskWorktrees.length > 0) {
      const repoIds = task.repo_ids?.length ? task.repo_ids : [task.repo_id ?? DEFAULT_REPO_ID]
      instruction += [
        '',
        '【隔离工作区】',
        ...(taskWorktrees.length > 1
          ? [
              '本次任务涉及多个仓库，每个仓库都有独立的 git worktree；只在对应仓库的 worktree 里修改文件：',
              ...taskWorktrees.map(worktree => `- ${worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID}: ${worktree.path}（分支 ${worktree.branch}，基线 commit ${worktree.baseCommit ?? '未知'}，仓库根 ${worktree.repoRoot ?? this.root}）`),
            ]
          : [`本次任务在独立 git worktree 中执行：${task.worktree.path}（分支 ${task.worktree.branch}；仓库 ${task.repo_id ?? DEFAULT_REPO_ID}${task.worktree.repoRoot ? ` @ ${task.worktree.repoRoot}` : ''}）。`]),
        `本次测试/审计证据必须绑定基线 commit：${taskWorktrees.map(worktree => `${worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID}=${worktree.baseCommit ?? '未知'}`).join('，')}；报告 EVIDENCE 时写清每个仓库的 commit（或说明你在其之上未提交的改动）。`,
        `主工作区是 ${this.root}，任务账本的唯一权威副本在 ${path.join(this.root, TEAM_DIR)}。`,
        '只在你自己的 worktree 里修改文件；不要修改主工作区，也不要改别的任务的 worktree。worktree 里可能带有旧的 `.super-team` 跟踪文件，不要把其中的 task/state 当作最新账本，也不要改它。',
        '不要自行 merge / rebase / cherry-pick 到主分支或别的分支；集成由 Host 在当前步骤完成时串行执行。除非工作包明确要求解决某个冲突，否则不要动主分支。',
        '测试、构建和证据都必须在对应仓库的 worktree 中真实执行；证据里写清文件路径、命令和结果，不要引用主工作区的旧结果冒充本次验证。多仓库任务请按仓库分别写明改动、命令和 commit。',
      ].join('\n')
    }
    if (task.active?.claimant !== 'employee-seat' && typeof task.active?.token === 'string' && task.active.token.trim()) {
      instruction += `\n\nTask token: ${task.active.token.trim()}`
    }
    await this._writeFileAtomic(handoffPath, taskHandoff(config, task, memoryText, employee))
    await this._writeFileAtomic(promptPath, instruction)
    task.active.promptPath = path.relative(this.root, promptPath)
    task.active.handoffPath = path.relative(this.root, handoffPath)
    return instruction
  }

  _role(config, roleId) {
    if (typeof roleId !== 'string' || !Object.hasOwn(config.roles, roleId)) {
      throw new TeamError('UNKNOWN_ROLE', `unknown role ${JSON.stringify(roleId)}; available roles: ${Object.keys(config.roles).join(', ')}`)
    }
    return config.roles[roleId]
  }

  _modelForStep(config, task, index, employee = null) {
    const roleId = task.steps[index]
    return task.model_overrides?.[`step:${index}`]
      ?? task.model_overrides?.[roleId]
      ?? employee?.model
      ?? null
  }

  async _initUnsafe() {
    await fs.mkdir(this.dir, { recursive: true })
    let wroteAny = false
    if (await fileExists(this.stateFile)) {
      throw new TeamError(
        'STORAGE_MIGRATION_REQUIRED',
        '.super-team/state.json is a legacy v1 ledger. This version stores each task under .super-team/tasks/. Run the storage migration before using the team.',
      )
    }
    const rawConfig = await this._readJson(this.configFile, () => {
      wroteAny = true
      return makeDefaultConfig(path.basename(this.root))
    })
    if (!(await fileExists(this.configFile))) await this._writeJson(this.configFile, rawConfig)
    const config = normalizeConfig(rawConfig, path.basename(this.root))
    const rawTicketTypes = Array.isArray(rawConfig.ticket_types) ? rawConfig.ticket_types : []
    if (rawTicketTypes.length !== config.ticket_types.length
      || rawTicketTypes.some((type, index) => !type
        || !TICKET_COLOR_TONES.includes(type.color)
        || type.color !== config.ticket_types[index]?.color)) {
      await this._writeJson(this.configFile, { ...rawConfig, ticket_types: config.ticket_types })
    }
    const rawSettings = rawConfig.settings && typeof rawConfig.settings === 'object' ? rawConfig.settings : {}
    if (
      rawSettings.memoryExcerptChars !== config.settings.memoryExcerptChars
      || rawSettings.pmMemoryExcerptChars !== config.settings.pmMemoryExcerptChars
    ) {
      await this._writeJson(this.configFile, {
        ...rawConfig,
        settings: {
          ...rawSettings,
          memoryExcerptChars: config.settings.memoryExcerptChars,
          pmMemoryExcerptChars: config.settings.pmMemoryExcerptChars,
        },
      })
    }
    await this._ensureEmployeesUnsafe(config, { onlyIfEmpty: true })
    if (!(await fileExists(this.tasksDir))) {
      wroteAny = true
      await fs.mkdir(this.tasksDir, { recursive: true })
    }
    const state = await this._readStateUnsafe()
    validateState(state)
    if (!state.updatedAt) state.updatedAt = nowIso()
    if (wroteAny) {
      await this._writeBoard(config, state)
    }
    return { config, state }
  }

  _makeOffice(config, sessionId, employees = []) {
    const at = nowIso()
    return {
      schemaVersion: 1,
      pmSessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
      pmEmployeeUid: this._primaryPmUid(employees, null),
      title: `PM · ${String(config.project.name).slice(0, 70)}`,
      createdAt: at,
      updatedAt: at,
      lastSeenAt: at,
      tick: null,
    }
  }

  async _readOfficeUnsafe() {
    const office = await this._readJson(this.officeFile, () => null)
    if (office === null) return null
    if (typeof office !== 'object' || Array.isArray(office) || office.schemaVersion !== 1) {
      throw new TeamError('OFFICE_INVALID', '.super-team/office.json is malformed or has an unsupported schemaVersion')
    }
    if (office.pmSessionId !== null && typeof office.pmSessionId !== 'string') {
      throw new TeamError('OFFICE_INVALID', '.super-team/office.json pmSessionId must be a string or null')
    }
    return office
  }

  async _ensureOfficeUnsafe(config, sessionId) {
    const normalizedSessionId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : undefined
    const employees = await this.ledger.readAllEmployees()
    if (employees.length === 0) await this._ensureEmployeesUnsafe(config)
    const syncedEmployees = employees.length === 0 ? await this.ledger.readAllEmployees() : employees
    const primaryPmUid = this._primaryPmUid(syncedEmployees, null)
    let office = await this._readOfficeUnsafe()
    let newlyBound = false
    if (office === null) {
      office = this._makeOffice(config, normalizedSessionId, syncedEmployees)
      await this._writeJson(this.officeFile, office)
      newlyBound = Boolean(normalizedSessionId)
    } else if (!office.pmSessionId && normalizedSessionId) {
      const at = nowIso()
      office.pmSessionId = normalizedSessionId
      office.updatedAt = at
      office.lastSeenAt = at
      await this._writeJson(this.officeFile, office)
      newlyBound = true
    }
    if (primaryPmUid && (typeof office.pmEmployeeUid !== 'string'
      || !syncedEmployees.some(employee => employee.uid === office.pmEmployeeUid && employee.roles.includes('pm')))) {
      office.pmEmployeeUid = primaryPmUid
      office.updatedAt = nowIso()
      await this._writeJson(this.officeFile, office)
    }
    return { office, newlyBound }
  }

  _assertPrimarySession(office, sessionId) {
    const normalizedSessionId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : undefined
    if (!normalizedSessionId || !office.pmSessionId || office.pmSessionId === normalizedSessionId) return
    throw new TeamError(
      'NOT_PRIMARY_PM',
      `this project already has a long-term PM session: ${office.pmSessionId} (${office.title}). Do not change team state from a different session. Return to that session; only if the user explicitly confirms moving the project headquarters to this session may you call superteam_adopt_session with confirm=true.`,
    )
  }

  async _requirePrimaryUnsafe(config, args) {
    const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : undefined
    const { office } = await this._ensureOfficeUnsafe(config, sessionId)
    this._assertPrimarySession(office, sessionId)
    return office
  }

  async _appendEvent(event) {
    const entry = { at: nowIso(), ...event }
    await this.ledger.appendEvent(entry)
    if (entry.event === 'employee_chat_bound' && typeof entry.employeeUid === 'string' && typeof entry.sessionId === 'string') {
      await this.ledger.rememberEmployeeSession(entry.employeeUid, entry.sessionId)
    }
  }

  async _saveState(config, state) {
    state.updatedAt = nowIso()
    const snapshot = STATE_SNAPSHOTS.get(state) ?? new Map()
    const changedTasks = []
    for (const task of state.tasks) {
      const previous = snapshot.get(task.id)
      let metaText = `${JSON.stringify(taskForStorage(task), null, 2)}\n`
      const nextHistoryText = historyText(task.history)
      const metaChanged = !previous || previous.metaText !== metaText
      const historyChanged = !previous || previous.historyText !== nextHistoryText
      if (!previous) {
        task.revision = 1
        metaText = `${JSON.stringify(taskForStorage(task), null, 2)}\n`
      } else if (metaChanged || historyChanged) {
        task.revision += 1
        metaText = `${JSON.stringify(taskForStorage(task), null, 2)}\n`
      }
      if (!previous || previous.metaText !== metaText || previous.historyText !== nextHistoryText) changedTasks.push(task)
      snapshot.set(task.id, { metaText, historyText: nextHistoryText })
    }
    await this.ledger.saveTasks(changedTasks, { schemaVersion: TASK_SCHEMA_VERSION })
    STATE_SNAPSHOTS.set(state, snapshot)
    STATE_CACHE.set(this.root, { version: ledgerDataVersion(this.root), state })
    await this._writeBoard(config, state)
  }

  async _writeBoard(config, state) {
    const now = nowIso()
    const active = state.tasks.filter(task => ['active', 'delivering'].includes(task.status))
    const pending = state.tasks.filter(task => task.status === 'pending')
    const needsHuman = state.tasks.filter(task => task.status === 'needs_human')
    const readyDelivery = state.tasks.filter(task => task.status === 'ready_delivery')
    const delivered = state.tasks.filter(task => task.status === 'delivered')
      .sort((a, b) => String(b.deliveredAt ?? '').localeCompare(String(a.deliveredAt ?? '')))
      .slice(0, config.settings.recentDeliveriesInStatus)
    const lines = [
      '# Superteam board',
      '',
      '> Generated by dsh-super-agent-team from `.super-team/tasks/`. Do not edit this file by hand; use the team tools.',
      '',
      `- Project: ${config.project.name}`,
      `- Goal: ${config.project.goal || '（未指定）'}`,
      `- Updated: ${now}`,
      `- Ledger: \`.super-team/\``,
      '',
      '## 进行中',
    ]
    if (active.length === 0) lines.push('- 无')
    for (const task of active) {
      const roleId = task.active?.kind === 'delivery' ? 'pm' : task.steps[task.active?.index ?? task.currentIndex]
      const stale = task.active?.startedAt && (Date.now() - Date.parse(task.active.startedAt) > config.settings.staleAfterMinutes * 60000)
      lines.push(`- ${task.id} — ${task.title} — ${roleId} — step ${task.currentIndex + 1}/${task.steps.length}${stale ? ' — **stale**' : ''}`)
    }
    lines.push('', '## 待开始')
    if (pending.length === 0) lines.push('- 无')
    for (const task of sortReady(pending.map(task => ({ ...task, kind: 'work', created_at: task.createdAt })))) {
      lines.push(`- ${task.id} — ${task.title} — next: ${task.steps[task.currentIndex]} — priority ${task.priority}${task.failures > 0 ? ` — retries ${task.failures}` : ''}`)
    }
    lines.push('', '## 等待用户决定')
    if (needsHuman.length === 0) lines.push('- 无')
    for (const task of needsHuman) {
      lines.push(`- ${task.id} — ${task.title}: ${task.gate?.question ?? 'blocked'}`)
    }
    lines.push('', '## 等待 PM 交付')
    if (readyDelivery.length === 0) lines.push('- 无')
    for (const task of readyDelivery) lines.push(`- ${task.id} — ${task.title}`)
    lines.push('', '## 最近交付')
    if (delivered.length === 0) lines.push('- 无')
    for (const task of delivered) {
      lines.push(`- ${task.id} — ${task.title} — ${task.deliveredAt ?? ''} — \`${task.deliveryPath ?? ''}\``)
    }
    const employees = await this.ledger.readAllEmployees()
    lines.push('', '## 岗位与员工')
    for (const [roleId, role] of Object.entries(config.roles)) {
      const holders = employees.filter(employee => employee.roles.includes(roleId))
      lines.push(`- ${roleId} (${role.name}): ${holders.length > 0 ? holders.map(employee => `${employee.name} (${employee.uid})`).join('、') : '暂无员工'}`)
    }
    lines.push('', '## 员工与记忆')
    for (const employee of employees) {
      lines.push(`- ${employee.uid} ${employee.name}（${employee.roles.join(', ')}）: 私有记忆在 \`.super-team/ledger.sqlite\` 的 employee_memory`)
    }
    lines.push('')
    await this._writeFileAtomic(this.boardFile, lines.join('\n'))
  }

  async rebuildBoard() {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readStateUnsafe()
      await this._writeBoard(config, state)
      return { board: path.relative(this.root, this.boardFile).split(path.sep).join('/') }
    })
  }

  async status(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : undefined
      const { office, newlyBound } = await this._ensureOfficeUnsafe(config, sessionId)
      const employees = await this.ledger.readAllEmployees()
      const primaryPmUid = this._primaryPmUid(employees, office)
      const isPrimaryPm = !sessionId || !office.pmSessionId || office.pmSessionId === sessionId
      if (sessionId && isPrimaryPm) {
        const at = nowIso()
        const lastSeen = Date.parse(office.lastSeenAt)
        if (!Number.isFinite(lastSeen) || Date.now() - lastSeen > 60000) {
          office.lastSeenAt = at
          await this._writeJson(this.officeFile, office)
        }
      }
      const iterationContext = isPrimaryPm
        ? await this._reconcileIterationUnsafe(config, state)
        : {
            iteration: await this._readIterationStateUnsafe(config),
            versions: await this._listVersionsUnsafe(),
          }
      if (!iterationContext.summary) {
        iterationContext.summary = buildIterationSummary({
          policy: config.iteration,
          iteration: iterationContext.iteration,
          versions: iterationContext.versions,
          tasks: state.tasks,
        })
      }
      const activeExists = state.tasks.some(task => ['active', 'delivering'].includes(task.status))
      const readiness = await this._parallelReadiness(config, state)
      const runningCount = state.tasks.filter(task => ['active', 'delivering'].includes(task.status)).length
      const effectiveMax = readiness.available ? readiness.effective : 1
      const hasCapacity = runningCount < effectiveMax
      const anotherDelivery = state.tasks.some(task => task.status === 'delivering')
      const active = state.tasks.filter(task => ['active', 'delivering'].includes(task.status)).map(task => {
        const kind = task.active?.kind ?? (task.status === 'delivering' ? 'delivery' : 'work')
        const roleId = kind === 'delivery' ? 'pm' : task.steps[task.active?.index ?? task.currentIndex]
        const employeeUid = kind === 'delivery'
          ? task.active?.employeeUid ?? primaryPmUid
          : task.active?.employeeUid ?? null
        const employee = employeeUid ? employees.find(item => item.uid === employeeUid) : null
        const stale = task.active?.startedAt
          ? Date.now() - Date.parse(task.active.startedAt) > config.settings.staleAfterMinutes * 60000
          : false
        return {
          task_id: task.id,
          revision: task.revision,
          title: task.title,
          repo_id: task.repo_id ?? DEFAULT_REPO_ID,
          repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
          type: task.type ?? 'task',
          severity: task.severity ?? null,
          labels: [...(task.labels ?? [])],
          parent_id: task.parent_id ?? null,
          resolution: task.resolution ?? null,
          relations: (task.relations ?? []).map(relation => ({ ...relation })),
          closed_by: task.closed_by ?? null,
          kind,
          role: roleId,
          employee_uid: employeeUid,
          employee_name: employee?.name ?? task.active?.employeeName ?? null,
          step_index: task.currentIndex,
          token: task.active?.token ?? '',
          worker_name: task.active?.workerName ?? '',
          claimed_at: task.active?.claimedAt ?? task.active?.startedAt ?? '',
          started_at: task.active?.startedAt ?? '',
          dispatched_at: task.active?.dispatchedAt ?? null,
          elapsed_ms: task.active?.startedAt && Number.isFinite(Date.parse(task.active.startedAt))
            ? Math.max(0, Date.now() - Date.parse(task.active.startedAt))
            : null,
          heartbeat_at: task.active?.heartbeatAt ?? null,
          lease_expires_at: task.active?.leaseExpiresAt ?? null,
          lease_expired: task.active?.leaseExpiresAt
            ? (Number.isFinite(Date.parse(task.active.leaseExpiresAt)) && Date.parse(task.active.leaseExpiresAt) <= Date.now())
            : false,
          model: task.active?.model ?? null,
          metrics: task.active?.metrics ?? null,
          stale,
          write_scopes: [...(task.write_scopes ?? [])],
          exclusive_scopes: [...(task.exclusive_scopes ?? [])],
          overlapping_write_scopes: kind === 'work' ? this._writeScopeOverlapsForTask(config, state, task) : [],
        }
      })
      const ready = []
      for (const task of sortReady(state.tasks.filter(task => task.status === 'pending').map(task => ({
        ...task,
        kind: 'work',
        created_at: task.createdAt,
      })))) {
        const roleId = task.steps[task.currentIndex]
        const role = config.roles[roleId]
        const assignedEmployeeUid = task.step_assignees?.[task.currentIndex] ?? null
        const eligibleEmployees = employees.filter(employee => employee.enabled
          && employee.roles.includes(roleId)
          && (!assignedEmployeeUid || employee.uid === assignedEmployeeUid)
          && this._employeeCanReadTaskRepos(config, employee, task))
        const dispatchable = eligibleEmployees.filter(employee => !employeeUsesSeat(employee))
        let canClaim = hasCapacity
          && dispatchable.length > 0
          && this._dependenciesSatisfied(task, state)
          && this._roleActiveCount(state, roleId) < this._roleQuota(config, roleId)
          && this._versionPendingTaskAllowed(task, state, iterationContext.iteration, iterationContext.versions)
        if (canClaim) {
          try {
            this._checkWriteAndResourceLocks(config, state, task)
          } catch {
            canClaim = false
          }
        }
        ready.push({
          task_id: task.id,
          revision: task.revision,
          title: task.title,
          type: task.type ?? 'task',
          severity: task.severity ?? null,
          labels: [...(task.labels ?? [])],
          parent_id: task.parent_id ?? null,
          resolution: task.resolution ?? null,
          relations: (task.relations ?? []).map(relation => ({ ...relation })),
          closed_by: task.closed_by ?? null,
          kind: 'work',
          role: roleId,
          role_name: role?.name ?? roleId,
          step_assignee_employee_uid: assignedEmployeeUid,
          eligible_employee_uids: eligibleEmployees.map(employee => employee.uid),
          step_index: task.currentIndex,
          step_number: task.currentIndex + 1,
          step_total: task.steps.length,
          priority: task.priority,
          attempt: task.failures + 1,
          depends_on: [...(task.depends_on ?? [])],
          dependencies_ready: this._dependenciesSatisfied(task, state),
          model_overrides: task.model_overrides ? { ...task.model_overrides } : {},
          budget: task.budget ? { ...task.budget } : null,
          memory_filter: [...(task.memory_filter ?? [])],
          can_claim: canClaim,
          version_id: task.version_id ?? null,
          prework_count: (task.prework ?? []).length,
          write_scopes: [...(task.write_scopes ?? [])],
          exclusive_scopes: [...(task.exclusive_scopes ?? [])],
          overlapping_write_scopes: this._writeScopeOverlapsForTask(config, state, task),
        })
      }
      for (const task of sortReady(state.tasks.filter(task => task.status === 'ready_delivery').map(task => ({
        ...task,
        kind: 'delivery',
        created_at: task.createdAt,
      })))) {
        ready.push({
          task_id: task.id,
          title: task.title,
          repo_id: task.repo_id ?? DEFAULT_REPO_ID,
          repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
          type: task.type ?? 'task',
          severity: task.severity ?? null,
          labels: [...(task.labels ?? [])],
          parent_id: task.parent_id ?? null,
          resolution: task.resolution ?? null,
          relations: (task.relations ?? []).map(relation => ({ ...relation })),
          closed_by: task.closed_by ?? null,
          kind: 'delivery',
          role: 'pm',
          employee_uid: primaryPmUid,
          employee_name: employees.find(employee => employee.uid === primaryPmUid)?.name ?? null,
          priority: task.priority,
          can_claim: !anotherDelivery && Boolean(employees.find(employee => employee.uid === primaryPmUid && employee.enabled)),
        })
      }
      const needsHuman = state.tasks.filter(task => task.status === 'needs_human').map(task => ({
        task_id: task.id,
        revision: task.revision,
        title: task.title,
        repo_id: task.repo_id ?? DEFAULT_REPO_ID,
        repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
        type: task.type ?? 'task',
        severity: task.severity ?? null,
        labels: [...(task.labels ?? [])],
        parent_id: task.parent_id ?? null,
        relations: (task.relations ?? []).map(relation => ({ ...relation })),
        resolution: task.resolution ?? null,
        closed_by: task.closed_by ?? null,
        question: task.gate?.question ?? '',
        options: task.gate?.options ?? [],
        asked_at: task.gate?.askedAt ?? '',
        resume_status: task.gate?.resumeStatus ?? 'pending',
      }))
      const recentlyDelivered = args.include_delivered === true
        ? state.tasks.filter(task => task.status === 'delivered')
          .sort((a, b) => String(b.deliveredAt ?? '').localeCompare(String(a.deliveredAt ?? '')))
          .slice(0, config.settings.recentDeliveriesInStatus)
          .map(task => ({ task_id: task.id, revision: task.revision, title: task.title, delivered_at: task.deliveredAt, delivery_path: task.deliveryPath }))
        : undefined
      const memory = []
      let pmMemoryText = ''
      for (const employee of employees) {
        const text = await this._readEmployeeMemory(employee.uid)
        if (employee.uid === primaryPmUid) pmMemoryText = text
        memory.push({
          employee_uid: employee.uid,
          employee_name: employee.name,
          roles: [...employee.roles],
          role_names: this._employeeRoleNames(employee, config),
          enabled: employee.enabled,
          chars: countChars(text),
          needs_compaction: countChars(text) > config.settings.memoryWarnChars,
        })
      }
      const pmMemoryStats = memory.find(item => item.employee_uid === primaryPmUid)
      const includeMemory = args.include_memory === true
      const pmMemory = includeMemory
        ? tailText(pmMemoryText, config.settings.pmMemoryExcerptChars)
        : null
      return {
        project: {
          root: this.root,
          ledger: TEAM_DIR,
          name: config.project.name,
          goal: config.project.goal,
        },
        office: {
          title: office.title,
          pm_session_id: office.pmSessionId,
          pm_employee_uid: primaryPmUid,
          is_primary_pm: isPrimaryPm,
          newly_bound: newlyBound,
          last_seen_at: office.lastSeenAt,
          tick: office.tick ?? null,
          warning: isPrimaryPm
            ? null
            : `This workspace already has a long-term PM session: ${office.pmSessionId} (${office.title}). Do not create or modify team state from this session. Continue in the primary session; only after the user explicitly confirms moving the project headquarters here may you call superteam_adopt_session with confirm=true.`,
        },
        roles: Object.entries(config.roles).map(([role, def]) => ({
          role,
          name: def.name,
          assignable: def.assignable,
          employees: employees.filter(employee => employee.roles.includes(role)).map(employee => ({
            employee_uid: employee.uid,
            employee_name: employee.name,
            enabled: employee.enabled,
            is_primary_pm: employee.uid === primaryPmUid,
          })),
        })),
        employees: employees.map(employee => this._publicEmployee(employee, config, office)),
        repos: this._repos(config).map(repo => this._repoPublic(repo, config)),
        default_repo_id: DEFAULT_REPO_ID,
        release_repo_id: this._releaseRepoId(config),
        ready: ready.sort((a, b) => {
          const kindRank = (t) => t.kind === 'delivery' ? 0 : 1
          const diffKind = kindRank(a) - kindRank(b)
          if (diffKind !== 0) return diffKind
          return (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1)
        }),
        active,
        blocked_by_active: activeExists,
        parallel: {
          requested: readiness.requested,
          effective_max: effectiveMax,
          running_count: runningCount,
          available: readiness.available,
          write_scope_mode: config.settings.writeScopeMode,
          resource_pools: structuredClone(config.settings.resourcePools ?? {}),
          ...(readiness.reason ? { reason: readiness.reason } : {}),
        },
        needs_human: needsHuman,
        ...(recentlyDelivered ? { recently_delivered: recentlyDelivered } : {}),
        employee_memory: memory,
        pm_memory_chars: pmMemoryStats?.chars ?? 0,
        pm_memory_needs_compaction: pmMemoryStats?.needs_compaction ?? false,
        ...(pmMemory ? { pm_memory: pmMemory.text, pm_memory_truncated: pmMemory.truncated } : {}),
        board: path.relative(this.root, this.boardFile),
        summary: {
          pending: state.tasks.filter(task => task.status === 'pending').length,
          active: active.length,
          ready_delivery: state.tasks.filter(task => task.status === 'ready_delivery').length,
          needs_human: needsHuman.length,
          delivered: state.tasks.filter(task => task.status === 'delivered').length,
          cancelled: state.tasks.filter(task => task.status === 'cancelled').length,
        },
        iteration: iterationContext.summary,
      }
    })
  }

  async taskCreate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const title = assertString(args.title, 'title', { max: 300 })
      const objective = assertString(args.objective, 'objective', { max: 12000 })
      const acceptance = assertString(args.acceptance, 'acceptance', { max: 12000 })
      const context = assertString(args.context, 'context', { required: false, max: 12000 })
      const goal = assertString(args.goal, 'goal', { required: false, max: 4000 })
      const priority = args.priority === undefined ? 'normal' : args.priority
      if (!['high', 'normal', 'low'].includes(priority)) {
        throw new TeamError('INVALID_ARGS', 'priority must be high, normal, or low')
      }
      const type = normalizeTaskType(args.type, config.ticket_types)
      const typeDefinition = config.ticket_types.find(item => item.key === type) ?? null
      const severity = normalizeTaskSeverity(args.severity)
      const labels = normalizeTaskLabels(args.labels)
      const parentId = validateTaskParent(args.parent_id ?? null, null, state.tasks)
      const relations = validateTaskRelations(normalizeTaskRelations(args.relations), null, state.tasks)
      const fieldDefinitions = await this._readTicketFieldsUnsafe()
      const customFields = {}
      for (const [key, value] of Object.entries(normalizeCustomFieldPatch(args.custom_fields, fieldDefinitions))) {
        if (value !== null) customFields[key] = value
      }
      const writeScopes = assertStringArray(args.write_scopes, 'write_scopes', { maxItems: 50 })
      if (config.settings.writeScopeMode === 'advisory' && args.write_scopes === undefined) {
        throw new TeamError('WRITE_SCOPES_REQUIRED', 'write_scopes is required in advisory write-scope mode; pass an explicit array (use [] only when the task genuinely writes no repository paths)')
      }
      const exclusiveScopes = normalizeExclusiveScopes(args.exclusive_scopes)
      const repoSelection = this._resolveRepoSelection(config, args)
      const dependsOn = assertStringArray(args.depends_on, 'depends_on', { maxItems: 32 })
      for (const dependencyId of dependsOn) {
        const dependency = state.tasks.find(item => item.id === dependencyId)
        if (!dependency) {
          throw new TeamError('INVALID_ARGS', `depends_on references unknown task ${dependencyId}`)
        }
      }
      let steps = assertStringArray(args.steps, 'steps', { maxItems: MAX_STEPS })
      if (steps.length === 0) {
        steps = [...(typeDefinition?.steps ?? config.settings.defaultSteps)]
      }
      for (const roleId of steps) {
        const role = this._role(config, roleId)
        if (!role.assignable) throw new TeamError('INVALID_ARGS', `role ${roleId} cannot be assigned task steps`)
      }
      const employees = await this.ledger.readAllEmployees()
      const stepAssignees = this._normalizeStepAssignees(config, employees, args.step_assignees, steps)
      if (args.assignee_employee_uid !== undefined && args.assignee_employee_uid !== null && args.assignee_employee_uid !== '') {
        const uid = assertString(args.assignee_employee_uid, 'assignee_employee_uid', { max: 32 })
        this._employeeForRole(config, employees, uid, steps[0], { field: 'assignee_employee_uid' })
        if (stepAssignees[0] && stepAssignees[0] !== uid) {
          throw new TeamError('INVALID_ARGS', 'assignee_employee_uid disagrees with step_assignees[0]')
        }
        stepAssignees[0] = uid
      }
      const modelOverrides = normalizeTaskModelOverrides(args.model_overrides, steps, config)
      const coAssigneeRoles = normalizeCoAssigneeRoles(args.assignee_roles, config, steps[0])
      const budget = normalizeTaskBudget(args.budget)
      const memoryFilter = assertStringArray(args.memory_filter, 'memory_filter', { maxItems: 10 })
      for (const keyword of memoryFilter) {
        if (keyword.length > 80) throw new TeamError('INVALID_ARGS', 'memory_filter entries must be at most 80 characters')
      }
      const primaryPmUid = this._primaryPmUid(employees, office)
      const requestedReporterRole = args.reporter_role === undefined || args.reporter_role === null || args.reporter_role === ''
        ? null
        : assertString(args.reporter_role, 'reporter_role', { max: 32 })
      let reporterEmployee
      let reporterRole
      if (args.reporter_employee_uid !== undefined && args.reporter_employee_uid !== null && args.reporter_employee_uid !== '') {
        reporterEmployee = this._employee(config, employees, assertString(args.reporter_employee_uid, 'reporter_employee_uid', { max: 32 }))
        reporterRole = requestedReporterRole ?? (reporterEmployee.roles.find(roleId => config.roles[roleId]?.assignable) ?? reporterEmployee.roles[0])
      } else if (requestedReporterRole && requestedReporterRole !== 'pm') {
        if (!config.roles[requestedReporterRole]) throw new TeamError('INVALID_ARGS', `reporter_role ${JSON.stringify(requestedReporterRole)} is not a role in this team`)
        reporterEmployee = employees.find(employee => employee.enabled && employee.roles.includes(requestedReporterRole))
        if (!reporterEmployee) throw new TeamError('NO_EMPLOYEE_FOR_ROLE', `no enabled employee holds reporter_role ${requestedReporterRole}`)
        reporterRole = requestedReporterRole
      } else {
        reporterEmployee = employees.find(employee => employee.uid === primaryPmUid)
        if (!reporterEmployee) throw new TeamError('EMPLOYEE_REQUIRED', 'this project has no PM employee to report the task')
        reporterRole = requestedReporterRole ?? 'pm'
      }
      if (!config.roles[reporterRole]) throw new TeamError('INVALID_ARGS', `reporter_role ${JSON.stringify(reporterRole)} is not a role in this team`)
      if (!reporterEmployee.roles.includes(reporterRole)) {
        throw new TeamError('EMPLOYEE_ROLE_MISMATCH', `reporter_employee_uid ${reporterEmployee.uid} (${reporterEmployee.name}) does not hold role ${reporterRole}`)
      }
      const id = `T${String(state.nextTaskNumber).padStart(4, '0')}`
      const at = nowIso()
      state.nextTaskNumber += 1
      if (goal && goal !== config.project.goal) config.project.goal = goal
      const task = {
        id,
        revision: 1,
        title,
        objective,
        acceptance,
        context,
        priority,
        write_scopes: writeScopes,
        exclusive_scopes: exclusiveScopes,
        depends_on: [...new Set(dependsOn)],
        model_overrides: modelOverrides,
        budget,
        memory_filter: [...new Set(memoryFilter)],
        steps,
        currentIndex: 0,
        status: 'pending',
        active: null,
        results: {},
        failures: 0,
        failureStats: { consecutive: 0, total: 0 },
        prework: [],
        feedback: [],
        decisions: [],
        history: [],
        gate: null,
        createdAt: at,
        updatedAt: at,
        createdBy: reporterEmployee.uid,
        createdByEmployeeUid: reporterEmployee.uid,
        deliveredAt: null,
        deliveryPath: null,
        version_id: null,
        version_gate: false,
        repo_id: repoSelection.repoId,
        repo_ids: repoSelection.repoIds,
        reporter_role: reporterRole,
        reporter_employee_uid: reporterEmployee.uid,
        assignee_role: steps[0],
        assignee_employee_uid: stepAssignees[0] ?? null,
        step_assignees: stepAssignees,
        co_assignee_roles: coAssigneeRoles,
        type,
        severity,
        labels,
        parent_id: parentId,
        relations,
        resolution: null,
        closed_by: null,
        closed_gate: null,
        custom_fields: customFields,
      }
      state.tasks.push(task)
      await this._writeJson(this.configFile, config)
      await this._saveState(config, state)
      await this._appendEvent({ event: 'task_created', taskId: id, role: reporterRole, employeeUid: reporterEmployee.uid, steps, priority, type, labels, title, reporterRole })
      return {
        task_id: id,
        revision: task.revision,
        title,
        repo_id: repoSelection.repoId,
        repo_ids: [...repoSelection.repoIds],
        status: 'pending',
        steps,
        current_role: steps[0],
        assignee_role: steps[0],
        assignee_employee_uid: stepAssignees[0] ?? null,
        step_assignees: stepAssignees,
        reporter_role: reporterRole,
        reporter_employee_uid: reporterEmployee.uid,
        assignee_roles: [steps[0], ...coAssigneeRoles],
        co_assignee_roles: [...coAssigneeRoles],
        priority,
        type,
        severity,
        labels,
        parent_id: parentId,
        relations,
        custom_fields: { ...customFields },
        total_steps: steps.length,
        depends_on: [...new Set(dependsOn)],
        model_overrides: modelOverrides,
        budget,
        memory_filter: [...new Set(memoryFilter)],
        hint: 'Call superteam_status, then claim the task when it is the next work to execute.',
      }
    })
  }

  async employeeTicketCreate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const employees = await this.ledger.readAllEmployees()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      if (!employee.enabled) throw new TeamError('EMPLOYEE_DISABLED', `employee ${employee.uid} ${employee.name} is disabled`)
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_CHAT', `this session is not the direct chat for employee ${employee.uid}`)
      }
      const type = normalizeTaskType(args.type, config.ticket_types)
      const typeDefinition = config.ticket_types.find(item => item.key === type) ?? null
      const steps = [...(typeDefinition?.steps ?? config.settings.defaultSteps)]
      if (steps.length === 0) throw new TeamError('INVALID_ARGS', `ticket type ${type} has no workflow`)
      for (const stepRole of steps) {
        if (!config.roles[stepRole]?.assignable) {
          throw new TeamError('INVALID_ARGS', `ticket type ${type} references unavailable role ${stepRole}`)
        }
      }
      const reporterRole = args.reporter_role === undefined || args.reporter_role === null || args.reporter_role === ''
        ? (employee.roles.find(roleId => config.roles[roleId]?.assignable) ?? employee.roles[0])
        : assertString(args.reporter_role, 'reporter_role', { max: 32 })
      if (!config.roles[reporterRole] || !employee.roles.includes(reporterRole)) {
        throw new TeamError('EMPLOYEE_ROLE_MISMATCH', `employee ${employee.uid} ${employee.name} does not hold role ${reporterRole}`)
      }
      const title = assertString(args.title, 'title', { max: 300 })
      const objective = assertString(args.objective, 'objective', { max: 12000 })
      const acceptance = assertString(args.acceptance, 'acceptance', { max: 12000 })
      const priority = args.priority === undefined ? 'normal' : args.priority
      if (!['high', 'normal', 'low'].includes(priority)) {
        throw new TeamError('INVALID_ARGS', 'priority must be high, normal, or low')
      }
      const severity = normalizeTaskSeverity(args.severity)
      const labels = normalizeTaskLabels(args.labels)
      const repoSelection = this._resolveRepoSelection(config, args)
      const id = `T${String(state.nextTaskNumber).padStart(4, '0')}`
      const at = nowIso()
      state.nextTaskNumber += 1
      const task = {
        id,
        revision: 1,
        title,
        objective,
        acceptance,
        context: '',
        priority,
        write_scopes: [],
        exclusive_scopes: [],
        depends_on: [],
        model_overrides: {},
        budget: null,
        memory_filter: [],
        steps,
        currentIndex: 0,
        status: 'pending',
        active: null,
        results: {},
        failures: 0,
        failureStats: { consecutive: 0, total: 0 },
        prework: [],
        feedback: [],
        decisions: [],
        history: [],
        gate: null,
        createdAt: at,
        updatedAt: at,
        createdBy: employee.uid,
        createdByEmployeeUid: employee.uid,
        deliveredAt: null,
        deliveryPath: null,
        version_id: null,
        version_gate: false,
        repo_id: repoSelection.repoId,
        repo_ids: repoSelection.repoIds,
        reporter_role: reporterRole,
        reporter_employee_uid: employee.uid,
        assignee_role: steps[0],
        assignee_employee_uid: null,
        step_assignees: steps.map(() => null),
        co_assignee_roles: [],
        type,
        severity,
        labels,
        parent_id: null,
        relations: [],
        resolution: null,
        closed_by: null,
        closed_gate: null,
        custom_fields: {},
      }
      state.tasks.push(task)
      await this._saveState(config, state)
      await this._appendEvent({ event: 'task_created', taskId: id, role: reporterRole, employeeUid: employee.uid, steps, priority, type, labels, title, reporterRole })
      return {
        task_id: id,
        revision: task.revision,
        title,
        repo_id: repoSelection.repoId,
        repo_ids: [...repoSelection.repoIds],
        status: 'pending',
        steps,
        current_role: steps[0],
        assignee_role: steps[0],
        assignee_employee_uid: null,
        step_assignees: [...task.step_assignees],
        assignee_roles: [steps[0]],
        reporter_role: reporterRole,
        reporter_employee_uid: employee.uid,
        priority,
        type,
        severity,
        labels,
        hint: 'Ticket submitted by this employee seat. A ticket is not claimed by submitting it; the PM/team loop will dispatch it according to its type workflow.',
      }
    })
  }

  async taskUpdate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
        throw new TeamError('INVALID_ARGS', 'expected_revision is required for superteam_task_update and must be a positive integer')
      }
      this._assertTaskRevision(task, args.expected_revision)
      if (task.version_gate) {
        throw new TeamError('VERSION_TASK_LOCKED', `task ${taskId} is the automatic release-gate ticket; its scope and steps are frozen by the version plan`)
      }
      if (['active', 'delivering'].includes(task.status)) {
        throw new TeamError('TASK_BUSY', `task ${taskId} is ${task.status}; finish or interrupt the active step before editing the task`)
      }
      if (!['pending', 'needs_human'].includes(task.status)) {
        throw new TeamError('TASK_NOT_EDITABLE', `task ${taskId} is ${task.status}; only pending or needs_human tasks can be edited`)
      }

      const fields = []
      const next = {}
      const taskCurrentIndex = task.currentIndex
      const taskOldAssignees = Array.from({ length: task.steps.length }, (_, index) => task.step_assignees?.[index] ?? null)
      const tailResultIndices = Object.keys(task.results ?? {})
        .map(Number)
        .filter(index => Number.isInteger(index) && index >= taskCurrentIndex)
      const flowEditable = taskCurrentIndex >= 0
        && taskCurrentIndex < task.steps.length
        && !tailResultIndices.length
        && task.gate?.resumeStatus !== 'ready_delivery'
      const assertFlowEditable = () => {
        if (flowEditable) return
        throw new TeamError('TASK_NOT_EDITABLE', `task ${taskId} cannot edit its workflow: the current step must exist and completed results cover only steps before it; resume_delivery and finalized workflows are not editable`)
      }
      const beforeFlow = {
        steps: [...task.steps],
        step_assignees: [...taskOldAssignees],
        assignee_role: task.assignee_role ?? null,
        assignee_employee_uid: task.assignee_employee_uid ?? null,
      }
      if (args.repo_id !== undefined || args.repo_ids !== undefined) {
        const selection = this._resolveRepoSelection(config, args, task)
        const changed = selection.repoId !== (task.repo_id ?? DEFAULT_REPO_ID)
          || JSON.stringify(selection.repoIds) !== JSON.stringify(this._taskRepoIds(task))
        if (changed) {
          if (task.worktree || task.extra_worktrees?.length || task.active || task.status !== 'pending' || (task.history?.length ?? 0) > 0) {
            throw new TeamError('TASK_NOT_EDITABLE', `task ${taskId} repository assignment can only change before the task starts and before any worktree exists`)
          }
          next.repo_id = selection.repoId
          next.repo_ids = selection.repoIds
          fields.push('repo_id', 'repo_ids')
        }
      }
      if (args.title !== undefined) {
        const value = assertString(args.title, 'title', { max: 300 })
        if (value !== task.title) { next.title = value; fields.push('title') }
      }
      if (args.objective !== undefined) {
        const value = assertString(args.objective, 'objective', { max: 12000 })
        if (value !== task.objective) { next.objective = value; fields.push('objective') }
      }
      if (args.acceptance !== undefined) {
        const value = assertString(args.acceptance, 'acceptance', { max: 12000 })
        if (value !== task.acceptance) { next.acceptance = value; fields.push('acceptance') }
      }
      if (args.context !== undefined) {
        const value = assertString(args.context, 'context', { required: false, max: 12000 })
        if (value !== (task.context ?? '')) { next.context = value; fields.push('context') }
      }
      if (args.priority !== undefined) {
        if (!['high', 'normal', 'low'].includes(args.priority)) {
          throw new TeamError('INVALID_ARGS', 'priority must be high, normal, or low')
        }
        if (args.priority !== task.priority) { next.priority = args.priority; fields.push('priority') }
      }
      if (args.type !== undefined) {
        const value = normalizeTaskType(args.type, config.ticket_types)
        if (value !== task.type) { next.type = value; fields.push('type') }
      }
      if (args.reporter_role !== undefined) {
        const value = assertString(args.reporter_role, 'reporter_role', { max: 32 })
        if (!config.roles[value]) throw new TeamError('INVALID_ARGS', `reporter_role ${JSON.stringify(value)} is not a role in this team`)
        if (args.reporter_employee_uid === undefined) {
          const holder = employees.find(employee => employee.enabled && employee.roles.includes(value))
          if (!holder) throw new TeamError('NO_EMPLOYEE_FOR_ROLE', `no enabled employee holds reporter_role ${value}`)
          if (holder.uid !== (task.reporter_employee_uid ?? null)) {
            next.reporter_employee_uid = holder.uid
            fields.push('reporter_employee_uid')
          }
        }
        if (value !== (task.reporter_role ?? 'pm')) { next.reporter_role = value; fields.push('reporter_role') }
      }
      if (args.reporter_employee_uid !== undefined) {
        if (args.reporter_employee_uid === null || args.reporter_employee_uid === '') {
          next.reporter_employee_uid = null
          if (task.reporter_employee_uid) fields.push('reporter_employee_uid')
        } else {
          const value = assertString(args.reporter_employee_uid, 'reporter_employee_uid', { max: 32 })
          const employee = this._employee(config, employees, value)
          const role = next.reporter_role ?? task.reporter_role ?? 'pm'
          if (!employee.roles.includes(role)) {
            throw new TeamError('EMPLOYEE_ROLE_MISMATCH', `reporter_employee_uid ${value} (${employee.name}) does not hold role ${role}`)
          }
          if (value !== (task.reporter_employee_uid ?? null)) { next.reporter_employee_uid = value; fields.push('reporter_employee_uid') }
        }
      }
      if (args.severity !== undefined) {
        const value = normalizeTaskSeverity(args.severity)
        if (value !== task.severity) { next.severity = value; fields.push('severity') }
      }
      if (args.labels !== undefined) {
        const value = normalizeTaskLabels(args.labels)
        if (JSON.stringify(value) !== JSON.stringify(task.labels ?? [])) { next.labels = value; fields.push('labels') }
      }
      if (args.parent_id !== undefined) {
        const value = validateTaskParent(args.parent_id, task.id, state.tasks)
        if (value !== (task.parent_id ?? null)) { next.parent_id = value; fields.push('parent_id') }
      }
      if (args.relations !== undefined) {
        const value = validateTaskRelations(normalizeTaskRelations(args.relations), task.id, state.tasks)
        if (JSON.stringify(value) !== JSON.stringify(task.relations ?? [])) { next.relations = value; fields.push('relations') }
      }
      if (args.write_scopes !== undefined) {
        const value = assertStringArray(args.write_scopes, 'write_scopes', { maxItems: 50 })
        if (JSON.stringify(value) !== JSON.stringify(task.write_scopes ?? [])) {
          next.write_scopes = value
          fields.push('write_scopes')
        }
      }
      if (args.exclusive_scopes !== undefined) {
        const value = normalizeExclusiveScopes(args.exclusive_scopes)
        if (JSON.stringify(value) !== JSON.stringify(task.exclusive_scopes ?? [])) {
          next.exclusive_scopes = value
          fields.push('exclusive_scopes')
        }
      }
      if (args.depends_on !== undefined) {
        const value = [...new Set(assertStringArray(args.depends_on, 'depends_on', { maxItems: 32 }))]
        if (value.includes(task.id)) throw new TeamError('INVALID_ARGS', 'depends_on cannot reference the task itself')
        for (const dependencyId of value) {
          const dependency = state.tasks.find(item => item.id === dependencyId)
          if (!dependency) {
            throw new TeamError('INVALID_ARGS', `depends_on references unknown task ${dependencyId}`)
          }
        }
        if (hasDependencyCycle(state.tasks, task.id, value)) {
          throw new TeamError('DEPENDENCY_CYCLE', `depends_on for ${task.id} would create a dependency cycle`)
        }
        if (JSON.stringify(value) !== JSON.stringify(task.depends_on ?? [])) {
          next.depends_on = value
          fields.push('depends_on')
        }
      }
      if (args.memory_filter !== undefined) {
        const value = [...new Set(assertStringArray(args.memory_filter, 'memory_filter', { maxItems: 10 }))]
        for (const keyword of value) {
          if (keyword.length > 80) throw new TeamError('INVALID_ARGS', 'memory_filter entries must be at most 80 characters')
        }
        if (JSON.stringify(value) !== JSON.stringify(task.memory_filter ?? [])) {
          next.memory_filter = value
          fields.push('memory_filter')
        }
      }
      if (args.budget !== undefined) {
        const value = normalizeTaskBudget(args.budget)
        if (JSON.stringify(value) !== JSON.stringify(task.budget ?? null)) {
          next.budget = value
          fields.push('budget')
        }
      }
      if (args.custom_fields !== undefined) {
        const fieldDefinitions = await this._readTicketFieldsUnsafe()
        const value = applyTaskCustomFieldPatch(task.custom_fields, args.custom_fields, fieldDefinitions)
        if (JSON.stringify(value) !== JSON.stringify(task.custom_fields ?? {})) {
          next.custom_fields = value
          fields.push('custom_fields')
        }
      }
      if (args.steps !== undefined) {
        assertFlowEditable()
        const value = assertStringArray(args.steps, 'steps', { maxItems: MAX_STEPS })
        if (value.length === 0) throw new TeamError('INVALID_ARGS', 'steps must contain at least one assignable role')
        if (value.length <= taskCurrentIndex) {
          throw new TeamError('INVALID_ARGS', `steps must keep at least ${taskCurrentIndex + 1} steps; completed steps cannot be removed`)
        }
        for (const roleId of value) {
          const role = this._role(config, roleId)
          if (!role.assignable) throw new TeamError('INVALID_ARGS', `role ${roleId} cannot be assigned task steps`)
        }
        const oldPrefix = task.steps.slice(0, taskCurrentIndex)
        const newPrefix = value.slice(0, taskCurrentIndex)
        if (JSON.stringify(oldPrefix) !== JSON.stringify(newPrefix)) {
          throw new TeamError('TASK_STEPS_PREFIX_LOCKED', `steps[0..${taskCurrentIndex - 1}] are already completed and locked for ${taskId}; only the current step and later steps may change`)
        }
        if (JSON.stringify(value) !== JSON.stringify(task.steps)) {
          next.steps = value
          fields.push('steps')
        }
      }
      {
        const finalSteps = next.steps ?? task.steps
        const oldPrefixAssignees = taskOldAssignees.slice(0, taskCurrentIndex)
        let assignees = null
        if (args.step_assignees !== undefined) {
          assertFlowEditable()
          assignees = this._normalizeStepAssignees(config, employees, args.step_assignees, finalSteps)
        } else if (next.steps !== undefined) {
          assignees = finalSteps.map((_, index) => index < taskCurrentIndex ? (taskOldAssignees[index] ?? null) : null)
        } else if (args.assignee_employee_uid !== undefined) {
          assertFlowEditable()
          assignees = finalSteps.map((_, index) => task.step_assignees?.[index] ?? null)
        } else if (task.step_assignees?.some(Boolean)) {
          assignees = this._normalizeStepAssignees(config, employees, task.step_assignees, finalSteps)
        }
        if (args.assignee_employee_uid !== undefined) {
          assertFlowEditable()
          if (!assignees) assignees = finalSteps.map((_, index) => task.step_assignees?.[index] ?? null)
          if (args.assignee_employee_uid === null || args.assignee_employee_uid === '') {
            assignees[taskCurrentIndex] = null
          } else {
            const uid = assertString(args.assignee_employee_uid, 'assignee_employee_uid', { max: 32 })
            this._employeeForRole(config, employees, uid, finalSteps[taskCurrentIndex], { field: 'assignee_employee_uid' })
            if (args.step_assignees !== undefined && assignees[taskCurrentIndex] && assignees[taskCurrentIndex] !== uid) {
              throw new TeamError('INVALID_ARGS', 'assignee_employee_uid disagrees with step_assignees for the current step')
            }
            assignees[taskCurrentIndex] = uid
          }
        }
        if (assignees) {
          const trimmed = finalSteps.map((_, index) => assignees[index] ?? null)
          if (JSON.stringify(trimmed.slice(0, taskCurrentIndex)) !== JSON.stringify(oldPrefixAssignees)) {
            throw new TeamError('TASK_STEPS_PREFIX_LOCKED', `step_assignees for completed steps are locked for ${taskId}; only the current step and later steps may be reassigned`)
          }
          if (JSON.stringify(trimmed) !== JSON.stringify(task.step_assignees ?? [])) {
            next.step_assignees = trimmed
            fields.push('step_assignees')
          }
          const currentUid = trimmed[taskCurrentIndex] ?? null
          if (currentUid !== (task.assignee_employee_uid ?? null)) {
            next.assignee_employee_uid = currentUid
            fields.push('assignee_employee_uid')
          }
          const currentRole = finalSteps[taskCurrentIndex] ?? null
          if (currentRole !== null && currentRole !== (task.assignee_role ?? null)) {
            next.assignee_role = currentRole
            fields.push('assignee_role')
          }
        }
      }
      if (args.assignee_roles !== undefined) {
        const finalSteps = next.steps ?? task.steps
        const primary = next.assignee_role ?? task.assignee_role ?? finalSteps[task.currentIndex] ?? finalSteps[0] ?? null
        const value = normalizeCoAssigneeRoles(args.assignee_roles, config, primary)
        if (JSON.stringify(value) !== JSON.stringify(task.co_assignee_roles ?? [])) {
          next.co_assignee_roles = value
          fields.push('assignee_roles')
        }
      }
      if (args.model_overrides !== undefined || next.steps !== undefined) {
        const steps = next.steps ?? task.steps
        let raw = args.model_overrides !== undefined ? args.model_overrides : task.model_overrides
        if (args.model_overrides === undefined && next.steps !== undefined) {
          raw = Object.fromEntries(Object.entries(task.model_overrides ?? {}).filter(([key]) => {
            if (!/^step:\d+$/.test(key)) return true
            return Number(key.slice('step:'.length)) < steps.length
          }))
        }
        const value = normalizeTaskModelOverrides(raw, steps, config)
        if (JSON.stringify(value) !== JSON.stringify(task.model_overrides ?? {})) {
          next.model_overrides = value
          fields.push('model_overrides')
        }
      }

      if (fields.length === 0) {
        return {
          task_id: task.id,
          updated: false,
          revision: task.revision,
          fields: [],
          custom_fields: { ...(task.custom_fields ?? {}) },
        }
      }
      Object.assign(task, next)
      task.updatedAt = nowIso()
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'task_updated',
        taskId: task.id,
        role: 'pm',
        employeeUid: office.pmEmployeeUid ?? null,
        fields,
        revision: task.revision,
      })
      if (['steps', 'step_assignees', 'assignee_role', 'assignee_employee_uid'].some(field => fields.includes(field))) {
        await this._appendEvent({
          event: 'ticket_flow_updated',
          taskId: task.id,
          role: 'pm',
          employeeUid: office.pmEmployeeUid ?? null,
          from_steps: beforeFlow.steps,
          to_steps: [...task.steps],
          from_step_assignees: beforeFlow.step_assignees,
          to_step_assignees: [...(task.step_assignees ?? [])],
          from_assignee_role: beforeFlow.assignee_role,
          to_assignee_role: task.assignee_role ?? null,
          from_assignee_employee_uid: beforeFlow.assignee_employee_uid,
          to_assignee_employee_uid: task.assignee_employee_uid ?? null,
          revision: task.revision,
        })
      }
      return {
        task_id: task.id,
        updated: true,
        revision: task.revision,
        fields,
        status: task.status,
        title: task.title,
        priority: task.priority,
        type: task.type,
        reporter_role: task.reporter_role ?? 'pm',
        reporter_employee_uid: task.reporter_employee_uid ?? null,
        assignee_role: task.assignee_role ?? task.steps[task.currentIndex] ?? null,
        assignee_employee_uid: task.assignee_employee_uid ?? null,
        step_assignees: [...(task.step_assignees ?? [])],
        assignee_roles: ticketAssigneeRoles(task),
        co_assignee_roles: [...(task.co_assignee_roles ?? [])],
        severity: task.severity,
        labels: [...(task.labels ?? [])],
        parent_id: task.parent_id ?? null,
        relations: (task.relations ?? []).map(relation => ({ ...relation })),
        custom_fields: { ...(task.custom_fields ?? {}) },
        steps: [...task.steps],
        depends_on: [...(task.depends_on ?? [])],
        write_scopes: [...(task.write_scopes ?? [])],
        exclusive_scopes: [...(task.exclusive_scopes ?? [])],
        budget: task.budget ? { ...task.budget } : null,
        memory_filter: [...(task.memory_filter ?? [])],
        model_overrides: task.model_overrides ? { ...task.model_overrides } : {},
        updated_at: task.updatedAt,
      }
    })
  }

  async claim(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      this._assertTaskRevision(task, args.expected_revision)
      if (task.status === 'active') throw new TeamError('TASK_ALREADY_ACTIVE', `task ${taskId} already has an active step`)
      if (task.status === 'delivering') throw new TeamError('TASK_ALREADY_DELIVERING', `task ${taskId} is already being delivered`)
      if (task.status === 'needs_human') throw new TeamError('NEEDS_HUMAN', `task ${taskId} is waiting for a human decision; ask the user and call superteam_resume`)
      if (task.status === 'delivered') throw new TeamError('TASK_ALREADY_DELIVERED', `task ${taskId} was already delivered`)
      if (task.status === 'cancelled') throw new TeamError('TASK_CANCELLED', `task ${taskId} was cancelled by its version and is a terminal record`)
      await this._assertVersionTaskClaimableUnsafe(config, state, task)
      if (args.workOnly === true && task.status === 'ready_delivery') {
        throw new TeamError('DELIVERY_CLAIM_REQUIRED', `task ${taskId} has no work step left; call superteam_claim(task_id) to get the delivery packet, then superteam_deliver`)
      }
      const running = state.tasks.filter(item => ['active', 'delivering'].includes(item.status))
      const token = randomUUID()
      const at = nowIso()
      if (task.status === 'pending') {
        const roleId = task.steps[task.currentIndex]
        const role = this._role(config, roleId)
        if (!role.assignable) throw new TeamError('ROLE_NOT_ASSIGNABLE', `role ${roleId} cannot execute task steps`)
        const repoDefs = this._taskRepoIds(task).map(id => this._resolveRepoId(config, id))
        const repoDef = repoDefs[0]
        const employees = await this.ledger.readAllEmployees()
        const assignedUid = task.step_assignees?.[task.currentIndex] ?? null
        let employee = null
        if (args.employee_uid !== undefined && args.employee_uid !== null && args.employee_uid !== '') {
          const uid = assertString(args.employee_uid, 'employee_uid', { max: 32 })
          employee = this._employeeForRole(config, employees, uid, roleId)
          if (assignedUid && assignedUid !== uid) {
            throw new TeamError('EMPLOYEE_ASSIGNMENT_MISMATCH', `step ${task.currentIndex + 1} of ${task.id} is assigned to employee ${assignedUid}; ${uid} cannot claim it`)
          }
        } else if (assignedUid) {
          employee = this._employeeForRole(config, employees, assignedUid, roleId)
        } else {
          const eligibleByRole = employees.filter(item => item.enabled && item.roles.includes(roleId))
          if (eligibleByRole.length === 0) {
            throw new TeamError('NO_EMPLOYEE_FOR_ROLE', `no enabled employee holds role ${roleId}; add an employee with that role before claiming ${task.id}`)
          }
          const eligible = eligibleByRole.filter(item => this._employeeCanReadTaskRepos(config, item, task))
          if (eligible.length === 0) {
            throw new TeamError('REPO_ACCESS_DENIED', `no enabled employee holding role ${roleId} may read every repository required by ${taskId} (${this._taskRepoIds(task).join(', ')}); grant repository read access first`)
          }
          employee = eligible.find(item => !employeeUsesSeat(item)) ?? eligible[0]
        }
        if (employee && !this._employeeCanReadTaskRepos(config, employee, task)) {
          const missing = this._taskRepoAccess(config, employee, task)
          throw new TeamError('REPO_ACCESS_DENIED', `employee ${employee.uid} (${employee.name}) lacks read access to repository ${missing.join(', ')} for ${taskId}`)
        }
        if (employee.wake?.enabled) {
          throw new TeamError('AUTONOMOUS_EMPLOYEE', `employee ${employee.uid} (${employee.name}) has autonomous wake enabled; its bound employee seat must claim this step through superteam_employee_work instead of the PM dispatching a temporary worker`)
        }
        if (employee.dispatch_via_chat) {
          throw new TeamError('EMPLOYEE_CHAT_DISPATCH', `employee ${employee.uid} (${employee.name}) is configured for direct-chat dispatch; Host will deliver this step to the employee's direct-chat seat instead of a temporary subagent; do not claim it here`)
        }
        if (!this._dependenciesSatisfied(task, state)) {
          const pendingDependencies = (task.depends_on ?? [])
            .filter(dependencyId => !state.tasks.some(other => other.id === dependencyId && other.status === 'delivered'))
          throw new TeamError('DEPENDENCIES_PENDING', `task ${taskId} depends on undelivered task(s): ${pendingDependencies.join(', ')}`)
        }
        const readiness = await this._parallelReadiness(config, state, repoDef)
        const worktreeReadiness = await this._worktreeReadiness(repoDef)
        const worktreeReadinesses = []
        for (const candidateRepo of repoDefs) {
          worktreeReadinesses.push({
            repo: candidateRepo,
            readiness: candidateRepo.id === repoDef.id ? worktreeReadiness : await this._worktreeReadiness(candidateRepo),
          })
        }
        let effectiveMax = readiness.available ? readiness.effective : 1
        if (readiness.requested > 1 && repoDefs.some(item => !(item.integrationCommand ?? '').trim())) effectiveMax = 1
        if (running.length >= effectiveMax) {
          if (effectiveMax === 1) {
            throw new TeamError('ANOTHER_TASK_ACTIVE', `task ${running[0].id} is still ${running[0].status}; finish it before claiming ${taskId}`)
          }
          throw new TeamError('PARALLEL_LIMIT', `${running.length} task(s) are already active (${running.map(item => item.id).join(', ')}); maxParallelWorkers is ${effectiveMax}`)
        }
        if (this._roleActiveCount(state, roleId) >= this._roleQuota(config, roleId)) {
          throw new TeamError('ROLE_CAPACITY', `role ${roleId} already has ${this._roleActiveCount(state, roleId)} active step(s); its roleConcurrency is ${this._roleQuota(config, roleId)}`)
        }
        const lockState = this._checkWriteAndResourceLocks(config, state, task)
        let parallelFallback = readiness.reason
        const createdWorktree = !task.worktree
        for (const entry of worktreeReadinesses) {
          if (!entry.readiness.supported) {
            throw new TeamError('WORKTREE_UNAVAILABLE', `task ${task.id} repository ${entry.repo.id} requires a git repository worktree: ${entry.readiness.reason ?? 'git worktree isolation is unavailable'}`)
          }
          if (!this._findTaskWorktree(task, entry.repo.id) && !entry.readiness.available) {
            throw new TeamError('WORKTREE_UNAVAILABLE', `task ${task.id} repository ${entry.repo.id} requires an isolated worktree, but ${entry.readiness.reason ?? 'git worktree isolation is unavailable'}`)
          }
        }
        try {
          for (const entry of worktreeReadinesses) {
            await this._ensureTaskWorktree(task, entry.readiness, entry.repo)
          }
        } catch (error) {
          if (createdWorktree) await this._discardTaskWorktree(task)
          if (error instanceof TeamError) throw error
          throw new TeamError('WORKTREE_UNAVAILABLE', `task ${task.id} requires an isolated worktree: ${error instanceof Error ? error.message : String(error)}`)
        }
        const attempt = task.failures + 1
        const workerName = sanitizeWorkerName(roleId, task.id, attempt)
        const resolvedModel = this._modelForStep(config, task, task.currentIndex, employee)
        const leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
        task.active = {
          kind: 'work',
          token,
          index: task.currentIndex,
          role: roleId,
          employeeUid: employee.uid,
          employeeName: employee.name,
          attempt,
          workerName,
          startedAt: at,
          claimedAt: at,
          heartbeatAt: at,
          leaseExpiresAt,
          claimant: 'pm',
          worktreePath: task.worktree?.path ?? null,
          repoId: repoDef.id,
          baseCommit: task.worktree?.baseCommit ?? readiness.head ?? null,
          model: resolvedModel,
        }
        task.status = 'active'
        task.assignee_role = roleId
        task.assignee_employee_uid = employee.uid
        task.updatedAt = at
        let instruction
        try {
          instruction = await this._prepareWorkPacket(config, task)
          await this._saveState(config, state)
        } catch (error) {
          if (createdWorktree) await this._discardTaskWorktree(task)
          throw error
        }
        await this._appendEvent({ event: 'claimed', taskId: task.id, role: roleId, employeeUid: employee.uid, stepIndex: task.currentIndex, attempt, workerName })
        return {
          kind: 'work',
          task_id: task.id,
          revision: task.revision,
          repo_id: repoDef.id,
          repo_ids: [...repoDefs.map(item => item.id)],
          repo_path: repoDef.path,
          role: roleId,
          employee_uid: employee.uid,
          employee_name: employee.name,
          step_index: task.currentIndex,
          step_number: task.currentIndex + 1,
          step_total: task.steps.length,
          token,
          worker_name: workerName,
          model: resolvedModel,
          handoff_path: task.active.handoffPath,
          instruction,
          worktree_path: task.worktree?.path ?? null,
          worktree_branch: task.worktree?.branch ?? null,
          worktrees: this._taskWorktrees(task).map(worktree => ({
            repo_id: worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID,
            path: worktree.path,
            branch: worktree.branch,
            base_commit: worktree.baseCommit ?? null,
          })),
          base_commit: task.active.baseCommit ?? null,
          parallel: {
            requested: readiness.requested,
            effective_max: effectiveMax,
            isolated: Boolean(task.worktree),
            ...(parallelFallback && readiness.requested > 1 ? { fallback: parallelFallback } : {}),
          },
          write_scope_mode: lockState?.writeScopeMode ?? config.settings.writeScopeMode,
          overlapping_write_scopes: lockState?.overlaps ?? [],
          exclusive_scopes: [...(task.exclusive_scopes ?? [])],
        }
      }
      if (task.status === 'ready_delivery') {
        const anotherDelivery = state.tasks.find(item => item.id !== task.id && item.status === 'delivering')
        if (anotherDelivery) {
          throw new TeamError('ANOTHER_DELIVERY', `task ${anotherDelivery.id} is already being delivered; finish its report first`)
        }
        const employees = await this.ledger.readAllEmployees()
        const pmEmployee = employees.find(employee => employee.uid === this._primaryPmUid(employees, office))
        if (!pmEmployee || !pmEmployee.enabled) {
          throw new TeamError('EMPLOYEE_REQUIRED', `task ${task.id} cannot be delivered without an enabled primary PM employee`)
        }
        task.active = { kind: 'delivery', token, startedAt: at, workerName: '', claimant: 'pm', employeeUid: pmEmployee.uid, employeeName: pmEmployee.name }
        task.status = 'delivering'
        task.updatedAt = at
        const handoffPath = path.join(this.dir, 'handoffs', task.id, 'delivery.context.md')
        await this._writeFileAtomic(handoffPath, taskHandoff(config, task))
        await this._saveState(config, state)
        await this._appendEvent({ event: 'delivery_claimed', taskId: task.id, role: 'pm', employeeUid: pmEmployee.uid })
        return {
          kind: 'delivery',
          task_id: task.id,
          revision: task.revision,
          role: 'pm',
          employee_uid: pmEmployee.uid,
          employee_name: pmEmployee.name,
          token,
          handoff_path: path.relative(this.root, handoffPath),
          instruction: deliveryPacket(config, task, handoffPath),
        }
      }
      throw new TeamError('INVALID_STATE', `task ${taskId} is ${task.status}`)
    })
  }

  _nextPendingTask(state, predicate = null) {
    return this._sortedReadyPending(state, predicate)[0] ?? null
  }

  _sortedPending(state) {
    const pending = state.tasks.filter(task => task.status === 'pending')
    pending.sort((a, b) => {
      const byPriority = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1)
      if (byPriority !== 0) return byPriority
      const byCreated = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))
      return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id)
    })
    return pending
  }

  _dependenciesSatisfied(task, state) {
    const dependsOn = Array.isArray(task.depends_on) ? task.depends_on : []
    if (dependsOn.length === 0) return true
    return dependsOn.every(dependencyId => state.tasks.some(other => other.id === dependencyId && other.status === 'delivered'))
  }

  _sortedReadyPending(state, predicate = null) {
    return this._sortedPending(state).filter(task => this._dependenciesSatisfied(task, state)
      && (typeof predicate !== 'function' || predicate(task)))
  }

  _roleQuota(config, roleId) {
    const configured = config.settings.roleConcurrency?.[roleId]
    return Number.isInteger(configured) && configured > 0
      ? Math.min(configured, config.settings.maxParallelWorkers)
      : config.settings.maxParallelWorkers
  }

  _failureStats(task) {
    if (!task.failureStats || typeof task.failureStats !== 'object') {
      task.failureStats = {
        consecutive: Number.isInteger(task.failures) && task.failures > 0 ? task.failures : 0,
        total: Number.isInteger(task.failures) && task.failures > 0 ? task.failures : 0,
      }
    }
    return task.failureStats
  }

  _recordTaskFailure(task, amount = 1) {
    const stats = this._failureStats(task)
    stats.consecutive = (stats.consecutive ?? 0) + amount
    stats.total = (stats.total ?? 0) + amount
    task.failures = stats.consecutive
    return task.failures
  }

  _recordTaskSuccess(task) {
    const stats = this._failureStats(task)
    stats.consecutive = 0
    task.failures = 0
  }

  _resetFailureBudget(task) {
    const stats = this._failureStats(task)
    stats.consecutive = 0
    task.failures = 0
  }

  _roleActiveCount(state, roleId) {
    return state.tasks.filter(task => task.status === 'active'
      && task.active?.kind === 'work'
      && (task.active?.role ?? task.steps[task.currentIndex]) === roleId).length
  }

  _roleCandidate(config, state, roleId, readiness, predicate = null) {
    const running = state.tasks.filter(task => ['active', 'delivering'].includes(task.status))
    const effectiveMax = readiness.available ? readiness.effective : 1
    if (this._roleActiveCount(state, roleId) >= this._roleQuota(config, roleId)) {
      return { task: null, reason: 'role-capacity', effectiveMax }
    }
    if (running.length >= effectiveMax) {
      return { task: null, reason: 'capacity', effectiveMax }
    }
    const pending = this._sortedReadyPending(state, predicate)
    if (effectiveMax <= 1) {
      const task = pending[0] ?? null
      if (!task) return { task: null, reason: 'no-pending', effectiveMax }
      if (task.steps[task.currentIndex] !== roleId) return { task: null, reason: 'order', effectiveMax }
      try {
        this._checkWriteAndResourceLocks(config, state, task)
      } catch (error) {
        return { task: null, reason: error instanceof TeamError ? error.code : 'locked', effectiveMax }
      }
      return { task, reason: null, effectiveMax }
    }
    for (const task of pending) {
      if (task.steps[task.currentIndex] !== roleId) continue
      try {
        this._checkWriteAndResourceLocks(config, state, task)
      } catch {
        continue
      }
      return { task, reason: null, effectiveMax }
    }
    return { task: null, reason: 'no-eligible', effectiveMax }
  }

  _employeeCanWorkTask(config, employee, task) {
    if (!employee.enabled) return false
    const index = task.currentIndex
    const roleId = task.steps[index]
    if (!roleId || !config.roles[roleId]?.assignable || !employee.roles.includes(roleId)) return false
    const assigned = task.step_assignees?.[index] ?? null
    if (assigned && assigned !== employee.uid) return false
    return this._employeeCanReadTaskRepos(config, employee, task)
  }

  _employeeCandidate(config, state, employee, readiness, predicate = null) {
    const running = state.tasks.filter(task => ['active', 'delivering'].includes(task.status))
    const effectiveMax = readiness.available ? readiness.effective : 1
    if (running.length >= effectiveMax) {
      return { task: null, reason: 'capacity', effectiveMax }
    }
    const pending = this._sortedReadyPending(state, predicate)
    if (effectiveMax <= 1) {
      const task = pending[0] ?? null
      if (!task) return { task: null, reason: 'no-pending', effectiveMax }
      if (!this._employeeCanWorkTask(config, employee, task)) return { task: null, reason: 'order', effectiveMax }
      const roleId = task.steps[task.currentIndex]
      if (this._roleActiveCount(state, roleId) >= this._roleQuota(config, roleId)) {
        return { task: null, reason: 'role-capacity', effectiveMax }
      }
      try {
        this._checkWriteAndResourceLocks(config, state, task)
      } catch (error) {
        return { task: null, reason: error instanceof TeamError ? error.code : 'locked', effectiveMax }
      }
      return { task, reason: null, effectiveMax }
    }
    for (const task of pending) {
      if (!this._employeeCanWorkTask(config, employee, task)) continue
      const roleId = task.steps[task.currentIndex]
      if (this._roleActiveCount(state, roleId) >= this._roleQuota(config, roleId)) continue
      try {
        this._checkWriteAndResourceLocks(config, state, task)
      } catch {
        continue
      }
      return { task, reason: null, effectiveMax }
    }
    return { task: null, reason: 'no-eligible', effectiveMax }
  }

  async employeeWorkStatus(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return { initialized: false }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readStateUnsafe()
      validateState(state)
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      const blocking = state.tasks.find(task => ['active', 'delivering'].includes(task.status)) ?? null
      const readiness = await this._parallelReadiness(config, state)
      const iteration = await this._readIterationStateUnsafe(config)
      const versions = await this._listVersionsUnsafe()
      const candidate = this._employeeCandidate(config, state, employee, readiness, (task) => this._versionPendingTaskAllowed(task, state, iteration, versions))
      const next = candidate.task
      const nextRoleId = next ? next.steps[next.currentIndex] : null
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      return {
        initialized: true,
        employee_uid: employee.uid,
        employee_name: employee.name,
        roles: [...employee.roles],
        wake_enabled: Boolean(employee.wake?.enabled),
        dispatch_via_chat: employee.dispatch_via_chat === true,
        every_minutes: employee.wake?.every_minutes ?? DEFAULT_ROLE_WAKE_MINUTES,
        chat_session_id: chat?.sessionId ?? null,
        actionable: Boolean(candidate.task),
        reason: candidate.reason,
        blocking_task_id: blocking?.id ?? null,
        next_task_id: next?.id ?? null,
        next_role_id: nextRoleId,
        parallel: {
          requested: readiness.requested,
          effective_max: candidate.effectiveMax,
          running_count: state.tasks.filter(task => ['active', 'delivering'].includes(task.status)).length,
        },
      }
    })
  }

  async employeeWakeScan() {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return { initialized: false, employees: [] }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readStateUnsafe()
      validateState(state)
      const employees = await this.ledger.readAllEmployees()
      const blocking = state.tasks.find(task => ['active', 'delivering'].includes(task.status)) ?? null
      const readiness = await this._parallelReadiness(config, state)
      const runningCount = state.tasks.filter(task => ['active', 'delivering'].includes(task.status)).length
      const iteration = await this._readIterationStateUnsafe(config)
      const versions = await this._listVersionsUnsafe()
      const pendingAllowed = (task) => this._versionPendingTaskAllowed(task, state, iteration, versions)
      const awake = []
      for (const employee of employees) {
        if (!employee.enabled || !employeeUsesSeat(employee)) continue
        const chat = await this.ledger.readEmployeeChat(employee.uid)
        const candidate = this._employeeCandidate(config, state, employee, readiness, pendingAllowed)
        const mail = (await this.ledger.readEmployeeMail(employee.uid))
          .filter(employeeMailNeedsAttention)
        const immediate = mail.filter(item => item.wakePolicy === 'immediate')
        const actionableWork = Boolean(candidate.task)
        const mailActionable = mail.length > 0 && (immediate.length > 0 || actionableWork)
        const wakeEnabled = Boolean(employee.wake?.enabled)
        const dispatchViaChat = employee.dispatch_via_chat === true
        awake.push({
          employee_uid: employee.uid,
          employee_name: employee.name,
          roles: [...employee.roles],
          role_names: this._employeeRoleNames(employee, config),
          every_minutes: employee.wake.every_minutes,
          chat_session_id: chat?.sessionId ?? null,
          wake_enabled: wakeEnabled,
          dispatch_via_chat: dispatchViaChat,
          actionable: actionableWork || (wakeEnabled && immediate.length > 0),
          work_actionable: actionableWork,
          mail_actionable: mailActionable,
          unread_mail_count: mail.length,
          immediate_mail_count: immediate.length,
          mail_preview: mail.slice(0, 8).map(item => ({
            id: item.id,
            type: item.type,
            title: item.title,
            summary: item.summary.slice(0, 180),
            wake_policy: item.wakePolicy,
            requires_ack: Boolean(item.requiresAck),
          })),
          reason: mailActionable ? 'mail' : candidate.reason,
          blocking_task_id: blocking?.id ?? null,
          next_task_id: candidate.task?.id ?? null,
          next_step_index: candidate.task?.currentIndex ?? null,
          candidate_priority: candidate.task?.priority ?? (immediate.length > 0 ? 'high' : null),
          candidate_created_at: candidate.task?.createdAt ?? mail[0]?.createdAt ?? null,
        })
      }
      return {
        initialized: true,
        project_name: config.project.name,
        parallel: {
          requested: readiness.requested,
          effective_max: readiness.available ? readiness.effective : 1,
          running_count: runningCount,
        },
        employees: awake,
      }
    })
  }

  async _git(args, options = {}) {
    try {
      const result = await execFileAsync('git', args, {
        cwd: options.cwd ?? this.root,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      })
      return String(result.stdout ?? '').trim()
    } catch (error) {
      const stdout = String(error?.stdout ?? '').trim()
      const stderr = String(error?.stderr ?? '').trim()
      throw new TeamError(
        options.code ?? 'GIT_COMMAND_FAILED',
        `${options.label ?? 'git command'} failed: ${stableOutput(stderr || stdout || error?.message || String(error), 4000)}`,
      )
    }
  }

  _repos(config) {
    if (Array.isArray(config.repos) && config.repos.length > 0) return config.repos
    return [{
      id: DEFAULT_REPO_ID,
      name: '主仓库',
      path: '.',
      integrationCommand: config.settings.integrationCommand ?? '',
      integrationTimeoutMs: config.settings.integrationTimeoutMs ?? DEFAULT_INTEGRATION_TIMEOUT_MS,
      enabled: true,
      access: normalizeRepoAccess(undefined, config.roles, { field: 'repos.main.access', errorCode: 'CONFIG_INVALID', defaultOpen: true }),
      accessExplicit: false,
    }]
  }

  _repoRoot(repo) {
    const candidate = path.resolve(this.root, repo?.path ?? '.')
    const relative = path.relative(this.root, candidate)
    if (!relative) return candidate
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new TeamError('REPO_INVALID', `repository ${repo?.id ?? '(unknown)'} path escapes the project root`)
    }
    return candidate
  }

  _repoPublic(repo, config) {
    return {
      id: repo.id,
      name: repo.name,
      path: repo.path,
      integration_command: repo.integrationCommand ?? '',
      integration_timeout_ms: repo.integrationTimeoutMs ?? config.settings.integrationTimeoutMs,
      enabled: repo.enabled !== false,
      is_main: repo.id === DEFAULT_REPO_ID,
      is_release: this._releaseRepoId(config) === repo.id,
      access: {
        read: [...(repo.access?.read ?? [])],
        write: [...(repo.access?.write ?? [])],
      },
      access_explicit: repo.accessExplicit === true,
    }
  }

  _assertRepoRootUnique(repos, repoId, root) {
    const canonical = canonicalPathOf(root)
    for (const other of repos) {
      if (other.id === repoId) continue
      let otherRoot
      try {
        otherRoot = canonicalPathOf(this._repoRoot(other))
      } catch {
        continue
      }
      if (otherRoot === canonical) {
        throw new TeamError('REPO_PATH_INVALID', `repository ${repoId} resolves to the same directory as repository ${other.id}`)
      }
    }
  }

  _releaseRepoId(config) {
    const repos = this._repos(config)
    const explicit = config.release_repo_id
    if (explicit) {
      const repo = repos.find(item => item.id === explicit && item.enabled !== false)
      if (repo) return repo.id
    }
    const main = repos.find(item => item.id === DEFAULT_REPO_ID && item.enabled !== false)
    if (main) return main.id
    return repos.find(item => item.enabled !== false)?.id ?? null
  }

  _resolveRepoId(config, raw, { allowDisabled = false } = {}) {
    const id = raw === undefined || raw === null || raw === ''
      ? DEFAULT_REPO_ID
      : assertString(raw, 'repo_id', { max: 40 })
    const repo = this._repos(config).find(item => item.id === id)
    if (!repo) {
      const available = this._repos(config).map(item => item.id).join(', ')
      throw new TeamError('REPO_NOT_FOUND', `unknown repository ${JSON.stringify(id)}; available: ${available}`)
    }
    if (!allowDisabled && repo.enabled === false) {
      throw new TeamError('REPO_DISABLED', `repository ${repo.id} is disabled`)
    }
    return repo
  }

  _repoOfTask(config, task, options = {}) {
    return this._resolveRepoId(config, task?.repo_id ?? DEFAULT_REPO_ID, options)
  }

  _taskRepoIds(task) {
    const ids = Array.isArray(task?.repo_ids) && task.repo_ids.length > 0
      ? task.repo_ids
      : [task?.repo_id ?? DEFAULT_REPO_ID]
    return [...new Set(ids)]
  }

  _taskRepoAccess(config, employee, task) {
    const repos = this._repos(config)
    const missing = []
    for (const repoId of this._taskRepoIds(task)) {
      const repo = repos.find(item => item.id === repoId)
      if (!repo || repoLevelForRoles(repo.access, config.roles, employee.roles) === 'none') missing.push(repoId)
    }
    return missing
  }

  _employeeCanReadTaskRepos(config, employee, task) {
    return this._taskRepoAccess(config, employee, task).length === 0
  }

  _resolveRepoSelection(config, args = {}, current = null) {
    let repoIds
    if (args.repo_ids !== undefined) {
      if (!Array.isArray(args.repo_ids) || args.repo_ids.length === 0) {
        throw new TeamError('INVALID_ARGS', 'repo_ids must be a non-empty array of repository ids')
      }
      if (args.repo_ids.length > 8) throw new TeamError('INVALID_ARGS', 'repo_ids supports at most 8 repositories')
      const ids = [...new Set(args.repo_ids.map(value => this._resolveRepoId(config, assertString(value, 'repo_ids[]', { max: 40 })).id))]
      if (args.repo_id !== undefined) {
        const primary = this._resolveRepoId(config, args.repo_id).id
        if (!ids.includes(primary)) throw new TeamError('INVALID_ARGS', 'repo_id must be one of repo_ids')
        repoIds = [primary, ...ids.filter(id => id !== primary)]
      } else {
        repoIds = ids
      }
    } else if (args.repo_id !== undefined) {
      const primary = this._resolveRepoId(config, args.repo_id).id
      const currentIds = current ? this._taskRepoIds(current) : null
      repoIds = currentIds && currentIds.includes(primary)
        ? [primary, ...currentIds.filter(id => id !== primary)]
        : [primary]
    } else {
      repoIds = current ? this._taskRepoIds(current) : [this._resolveRepoId(config, undefined).id]
    }
    return { repoId: repoIds[0], repoIds }
  }

  _taskWorktrees(task) {
    return [task?.worktree, ...(task?.extra_worktrees ?? [])].filter(Boolean)
  }

  _findTaskWorktree(task, repoId) {
    const id = repoId ?? task?.repo_id ?? DEFAULT_REPO_ID
    if (task?.worktree && (task.worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID) === id) return task.worktree
    return (task?.extra_worktrees ?? []).find(worktree => worktree.repoId === id) ?? null
  }

  _setTaskWorktree(task, repoId, worktree) {
    const primaryId = task.repo_id ?? DEFAULT_REPO_ID
    if (repoId === primaryId) {
      task.worktree = worktree
      return
    }
    const extras = (task.extra_worktrees ?? []).filter(item => item.repoId !== repoId)
    extras.push(worktree)
    task.extra_worktrees = extras
  }

  _removeTaskWorktree(task, repoId) {
    const primaryId = task.repo_id ?? DEFAULT_REPO_ID
    if (repoId === primaryId) delete task.worktree
    else if (Array.isArray(task.extra_worktrees)) {
      task.extra_worktrees = task.extra_worktrees.filter(item => item.repoId !== repoId)
      if (task.extra_worktrees.length === 0) delete task.extra_worktrees
    }
  }

  _normalizeRepoPath(rawPath, repoId) {
    const text = assertString(rawPath, 'path', { max: 300 })
    if (path.isAbsolute(text)) throw new TeamError('INVALID_ARGS', 'repository path must be relative to the project root')
    const resolved = path.resolve(this.root, text)
    const relative = path.relative(this.root, resolved)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new TeamError('INVALID_ARGS', 'repository path must stay inside the project root')
    }
    const normalized = relative ? relative.split(path.sep).join('/') : '.'
    if (normalized === '.super-team' || normalized.startsWith('.super-team/')) {
      throw new TeamError('INVALID_ARGS', 'repository path cannot point inside .super-team')
    }
    if (repoId === DEFAULT_REPO_ID && normalized !== '.') {
      throw new TeamError('INVALID_ARGS', 'the main repository path must stay "."')
    }
    return normalized
  }

  _repoSummary(config) {
    const releaseId = this._releaseRepoId(config)
    return {
      repos: this._repos(config).map(repo => this._repoPublic(repo, config)),
      default_repo_id: DEFAULT_REPO_ID,
      release_repo_id: releaseId,
      hint: 'Each ticket belongs to one repository. Unversioned tickets remain backlog. The release gate runs in the configured release repository.',
    }
  }

  async repoList(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      return this._repoSummary(config)
    })
  }

  async repoAdd(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const id = assertString(args.id ?? args.repo_id, 'id', { max: 40 })
      if (!REPO_ID_RE.test(id)) {
        throw new TeamError('INVALID_ARGS', 'repository id must use lowercase letters, digits, "_" or "-" and be at most 40 characters')
      }
      const repos = [...this._repos(config)]
      if (repos.some(repo => repo.id === id)) throw new TeamError('REPO_EXISTS', `repository ${id} already exists`)
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : id
      const repoPath = this._normalizeRepoPath(args.path, id)
      const repo = {
        id,
        name,
        path: repoPath,
        integrationCommand: normalizeRepoIntegrationCommand(args.integration_command ?? args.integrationCommand ?? '', `repo ${id} integration_command`),
        integrationTimeoutMs: normalizeRepoIntegrationTimeout(args.integration_timeout_ms ?? args.integrationTimeoutMs, config.settings.integrationTimeoutMs),
        enabled: args.enabled === undefined ? true : args.enabled === true,
        access: normalizeRepoAccess(args.access, config.roles, {
          field: `repo ${id} access`,
          errorCode: 'INVALID_ARGS',
          defaultOpen: false,
        }),
        accessExplicit: true,
      }
      const root = this._repoRoot(repo)
      let stat
      try { stat = await fs.stat(root) } catch { stat = null }
      if (!stat || !stat.isDirectory()) throw new TeamError('REPO_PATH_INVALID', `repository path ${JSON.stringify(repo.path)} is not an existing directory`)
      const repoState = await this._repoState(repo)
      if (!repoState.supported) throw new TeamError('REPO_PATH_INVALID', `repository ${id} path ${JSON.stringify(repo.path)} is not a git repository root: ${repoState.reason}`)
      this._assertRepoRootUnique(repos, id, root)
      config.repos = [...repos, repo]
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'repo_added', repoId: id, path: repo.path, access: repo.access, accessExplicit: repo.accessExplicit })
      return { added: true, repo: this._repoPublic(repo, config), ...this._repoSummary(config) }
    })
  }

  async repoUpdate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const repoId = assertString(args.repo_id ?? args.id, 'repo_id', { max: 40 })
      const repos = [...this._repos(config)]
      const index = repos.findIndex(repo => repo.id === repoId)
      if (index === -1) throw new TeamError('REPO_NOT_FOUND', `unknown repository ${repoId}`)
      const repo = { ...repos[index] }
      if (args.name !== undefined) repo.name = assertString(args.name, 'name', { max: 120 })
      if (args.path !== undefined) {
        const nextPath = this._normalizeRepoPath(args.path, repoId)
        if (nextPath !== repo.path) {
          const used = state.tasks.some(task => this._taskRepoIds(task).includes(repoId)
            && this._taskWorktrees(task).some(worktree => (worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID) === repoId))
          if (used) throw new TeamError('REPO_IN_USE', `repository ${repoId} has task worktrees; clean or deliver them before changing its path`)
          const root = this._repoRoot({ ...repo, path: nextPath })
          let stat
          try { stat = await fs.stat(root) } catch { stat = null }
          if (!stat || !stat.isDirectory()) throw new TeamError('REPO_PATH_INVALID', `repository path ${JSON.stringify(nextPath)} is not an existing directory`)
          const repoState = await this._repoState({ ...repo, path: nextPath })
          if (!repoState.supported) throw new TeamError('REPO_PATH_INVALID', `repository ${repoId} path ${JSON.stringify(nextPath)} is not a git repository root: ${repoState.reason}`)
          repo.path = nextPath
        }
      }
      if (args.integration_command !== undefined || args.integrationCommand !== undefined) {
        repo.integrationCommand = normalizeRepoIntegrationCommand(args.integration_command ?? args.integrationCommand, `repo ${repoId} integration_command`)
      }
      if (args.integration_timeout_ms !== undefined || args.integrationTimeoutMs !== undefined) {
        const raw = args.integration_timeout_ms ?? args.integrationTimeoutMs
        if (!Number.isInteger(raw) || raw < MIN_INTEGRATION_TIMEOUT_MS || raw > MAX_INTEGRATION_TIMEOUT_MS) {
          throw new TeamError('INVALID_ARGS', `integration_timeout_ms must be an integer between ${MIN_INTEGRATION_TIMEOUT_MS} and ${MAX_INTEGRATION_TIMEOUT_MS}`)
        }
        repo.integrationTimeoutMs = raw
      }
      if (args.enabled !== undefined) {
        if (typeof args.enabled !== 'boolean') throw new TeamError('INVALID_ARGS', 'enabled must be a boolean')
        if (repoId === DEFAULT_REPO_ID && args.enabled === false) {
          throw new TeamError('REPO_IN_USE', 'the main repository cannot be disabled')
        }
        repo.enabled = args.enabled
      }
      if (args.access !== undefined) {
        repo.access = normalizeRepoAccess(args.access, config.roles, {
          field: `repo ${repoId} access`,
          errorCode: 'INVALID_ARGS',
          defaultOpen: args.access === undefined || args.access === null,
        })
        repo.accessExplicit = true
      }
      this._assertRepoRootUnique(repos, repoId, this._repoRoot(repo))
      const previousAccess = repos[index].access ?? null
      repos[index] = repo
      config.repos = repos
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'repo_updated', repoId, fields: Object.keys(args).filter(key => ['name', 'path', 'integration_command', 'integrationCommand', 'integration_timeout_ms', 'integrationTimeoutMs', 'enabled', 'access'].includes(key)) })
      if (args.access !== undefined) {
        await this._appendEvent({
          event: 'repo_access_updated',
          repoId,
          from: previousAccess,
          to: repo.access,
        })
      }
      return { updated: true, repo: this._repoPublic(repo, config), ...this._repoSummary(config) }
    })
  }

  async repoRemove(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const repoId = assertString(args.repo_id ?? args.id, 'repo_id', { max: 40 })
      if (repoId === DEFAULT_REPO_ID) throw new TeamError('REPO_IN_USE', 'the main repository cannot be removed')
      const repos = this._repos(config)
      if (!repos.some(repo => repo.id === repoId)) throw new TeamError('REPO_NOT_FOUND', `unknown repository ${repoId}`)
      const used = state.tasks.some(task => this._taskRepoIds(task).includes(repoId))
      if (used) throw new TeamError('REPO_IN_USE', `repository ${repoId} is referenced by existing tickets and cannot be removed`)
      if (config.release_repo_id === repoId) {
        throw new TeamError('REPO_IN_USE', `repository ${repoId} is the configured release repository; choose another release repository first`)
      }
      const remaining = repos.filter(repo => repo.id !== repoId)
      config.repos = remaining.some(repo => repo.id === DEFAULT_REPO_ID) ? remaining : [{
        id: DEFAULT_REPO_ID,
        name: '主仓库',
        path: '.',
        integrationCommand: config.settings.integrationCommand ?? '',
        integrationTimeoutMs: config.settings.integrationTimeoutMs ?? DEFAULT_INTEGRATION_TIMEOUT_MS,
        enabled: true,
      }, ...remaining]
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'repo_removed', repoId })
      return { removed: true, repo_id: repoId, ...this._repoSummary(config) }
    })
  }

  async repoSetRelease(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const repo = this._resolveRepoId(config, args.repo_id ?? args.id)
      config.release_repo_id = repo.id
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'repo_release_selected', repoId: repo.id })
      return { release_repo_id: repo.id, ...this._repoSummary(config) }
    })
  }

  async _repoState(repo = null) {
    const repoRoot = repo ? this._repoRoot(repo) : path.resolve(this.root)
    try {
      const top = path.resolve(await this._git(['rev-parse', '--show-toplevel'], { cwd: repoRoot }))
      const root = path.resolve(repoRoot)
      const left = process.platform === 'win32' ? top.toLowerCase() : top
      const right = process.platform === 'win32' ? root.toLowerCase() : root
      if (left !== right) {
        return { supported: false, reason: `${repoRoot} is not the git repository root` }
      }
      const head = await this._git(['rev-parse', 'HEAD'], { cwd: repoRoot })
      const dirty = await this._git([
        'status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude).super-team',
      ], { cwd: repoRoot })
      return {
        supported: true,
        head,
        clean: dirty === '',
        ...(dirty ? { reason: `main worktree has uncommitted tracked changes outside .super-team: ${stableOutput(dirty, 600)}` } : {}),
      }
    } catch (error) {
      return { supported: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  async _ensureWorktreeExclude(repoRoot = this.root) {
    const raw = await this._git(['rev-parse', '--git-common-dir'], { cwd: repoRoot })
    const commonDir = path.isAbsolute(raw) ? raw : path.resolve(repoRoot, raw)
    const excludeFile = path.join(commonDir, 'info', 'exclude')
    let current = ''
    try {
      current = await fs.readFile(excludeFile, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    if (current.split(/\r?\n/).some(line => line.trim() === '.super-team/worktrees/')) return
    await fs.mkdir(path.dirname(excludeFile), { recursive: true })
    const separator = current && !current.endsWith('\n') ? '\n' : ''
    await fs.appendFile(excludeFile, `${separator}# dsh-super-agent-team task worktrees\n.super-team/worktrees/\n`, 'utf8')
  }

  async _worktreeReadiness(repo = null) {
    const state = await this._repoState(repo)
    if (!state.supported) return { supported: false, available: false, reason: state.reason }
    return {
      supported: true,
      available: true,
      reason: state.clean ? null : state.reason,
      head: state.head,
      dirty: !state.clean,
    }
  }

  _worktreeHolders(state, excludeTaskId = null) {
    return state.tasks.filter(task => task.id !== excludeTaskId
      && this._taskWorktrees(task).some(worktree => !worktree.integratedAt)
      && ['active', 'delivering', 'ready_delivery', 'pending', 'needs_human'].includes(task.status))
  }

  _activeWorkTasks(state, excludeTaskId = null) {
    return state.tasks.filter(task => task.id !== excludeTaskId
      && task.status === 'active'
      && task.active?.kind === 'work')
  }

  _activeWorkRole(task) {
    return task.active?.role ?? task.steps[task.currentIndex]
  }

  _roleInResourcePool(settings, roleId) {
    return Object.entries(settings.resourcePools ?? {})
      .filter(([, pool]) => pool.members.includes(roleId))
      .map(([name]) => name)
  }

  _writeScopeOverlapsForTask(config, state, task) {
    const overlaps = []
    for (const holder of this._worktreeHolders(state, task.id)) {
      const paths = writeScopeOverlaps(task, holder)
      if (paths.length === 0) continue
      overlaps.push({
        task_id: holder.id,
        title: holder.title,
        status: holder.status,
        repo_id: holder.repo_id ?? DEFAULT_REPO_ID,
        scopes: [...new Set(paths.flatMap(item => [item.scope, item.other_scope]))],
        pairs: paths,
      })
    }
    return overlaps
  }

  _checkExclusiveResources(config, state, task) {
    const settings = config.settings
    const exclusive = Array.isArray(task.exclusive_scopes) ? task.exclusive_scopes : []
    for (const scope of exclusive) {
      const pool = settings.resourcePools?.[scope]
      const holders = this._activeWorkTasks(state, task.id).filter(holder => holder.exclusive_scopes?.includes(scope)
        || (pool && (pool.members.includes(this._activeWorkRole(holder)) || holder.exclusive_scopes?.includes(scope))))
      if (holders.length > 0) {
        throw new TeamError('RESOURCE_LOCKED', `exclusive resource "${scope}" is held by active task ${holders[0].id} (${holders[0].title}); retry after it finishes`)
      }
    }
  }

  _checkWriteAndResourceLocks(config, state, task) {
    const settings = config.settings
    const nextRole = task.steps[task.currentIndex]
    const pools = settings.resourcePools ?? {}
    const rolePools = this._roleInResourcePool(settings, nextRole)
    for (const poolName of rolePools) {
      const pool = pools[poolName]
      const taskExclusive = task.exclusive_scopes?.includes(poolName)
      const activeHolders = this._activeWorkTasks(state, task.id).filter(holder => holder.exclusive_scopes?.includes(poolName)
        || pool.members.includes(this._activeWorkRole(holder)))
      if (taskExclusive) {
        if (activeHolders.length > 0) {
          throw new TeamError('RESOURCE_LOCKED', `task ${task.id} requires exclusive resource pool "${poolName}", but active task ${activeHolders[0].id} (${activeHolders[0].title}) is still using it`)
        }
      } else if (activeHolders.length >= pool.capacity) {
        throw new TeamError('RESOURCE_LOCKED', `resource pool "${poolName}" is full (${activeHolders.map(item => item.id).join(', ')}); capacity is ${pool.capacity}`)
      }
    }
    this._checkExclusiveResources(config, state, task)
    const overlaps = this._writeScopeOverlapsForTask(config, state, task)
    if (settings.writeScopeMode === 'strict') {
      const conflicting = overlaps[0] ?? null
      if (conflicting) {
        throw new TeamError(
          'WRITE_SCOPE_LOCKED',
          `write scopes of ${task.id} overlap with active task ${conflicting.task_id} (${conflicting.title}) at ${conflicting.scopes.join(', ')}; finish or deliver that task first (switch settings.writeScopeMode to "advisory" for optimistic overlap)`,
        )
      }
    }
    return { writeScopeMode: settings.writeScopeMode, overlaps }
  }

  async _parallelReadiness(config, state, repo = null) {
    const requested = config.settings.maxParallelWorkers ?? 1
    if (requested <= 1) return { requested, effective: 1, available: false, reason: 'maxParallelWorkers is 1' }
    const integrationCommand = repo
      ? (repo.integrationCommand ?? '')
      : (Array.isArray(config.repos)
          ? (this._repos(config).some(item => item.enabled !== false && (item.integrationCommand ?? '').trim()) ? 'configured' : '')
          : (config.settings.integrationCommand ?? ''))
    if (!integrationCommand.trim()) {
      return { requested, effective: 1, available: false, reason: 'integrationCommand is not configured' }
    }
    const shared = state.tasks.find(task => ['active', 'delivering', 'ready_delivery'].includes(task.status)
      && !task.worktree
      && !task.integration?.merged)
    if (shared) {
      return {
        requested,
        effective: 1,
        available: false,
        reason: `task ${shared.id} is still working in the shared project workspace`,
      }
    }
    if (!repo) {
      if (Array.isArray(config.repos)) return { requested, effective: requested, available: true, reason: null, head: null }
      const defaultState = await this._repoState(null)
      if (!defaultState.supported) return { requested, effective: 1, available: false, reason: defaultState.reason }
      return { requested, effective: requested, available: true, reason: null, head: defaultState.head }
    }
    const repoState = await this._repoState(repo)
    if (!repoState.supported) return { requested, effective: 1, available: false, reason: repoState.reason }
    return { requested, effective: requested, available: true, reason: null, head: repoState.head }
  }

  async _ensureTaskWorktree(task, readiness, repo = null) {
    const repoId = repo?.id ?? task.repo_id ?? DEFAULT_REPO_ID
    const repoRoot = repo ? this._repoRoot(repo) : this.root
    const existing = this._findTaskWorktree(task, repoId)
    if (existing) {
      try {
        await fs.access(existing.path)
        delete existing.removedAt
        delete existing.cleanupError
        return existing
      } catch (error) {
        if (error?.code !== 'ENOENT' || !existing.removedAt) {
          throw new TeamError('WORKTREE_MISSING', `task ${task.id} worktree is missing: ${existing.path}`)
        }
        try {
          await this._git(['rev-parse', '--verify', `refs/heads/${existing.branch}`], { cwd: repoRoot, code: 'WORKTREE_BRANCH_MISSING' })
          await this._ensureWorktreeExclude(repoRoot)
          await fs.mkdir(path.dirname(existing.path), { recursive: true })
          await this._git(['worktree', 'add', existing.path, existing.branch], { cwd: repoRoot, label: 'git worktree restore' })
        } catch (restoreError) {
          throw new TeamError('WORKTREE_RESTORE_FAILED', `task ${task.id} worktree ${existing.path} could not be restored from branch ${existing.branch}: ${errorText(restoreError, 1200)}`)
        }
        delete existing.removedAt
        delete existing.cleanupError
        existing.restoredAt = nowIso()
        return existing
      }
    }
    if (!readiness.available) {
      throw new TeamError('WORKTREE_UNAVAILABLE', `worktree isolation is unavailable: ${readiness.reason ?? 'parallel workers are not ready'}`)
    }
    await this._ensureWorktreeExclude(repoRoot)
    const branch = `superteam-${task.id.toLowerCase()}-${randomUUID().slice(0, 8)}`
    const worktreePath = repoId === DEFAULT_REPO_ID
      ? path.join(this.dir, 'worktrees', task.id)
      : path.join(this.dir, 'worktrees', repoId, task.id)
    await fs.mkdir(path.dirname(worktreePath), { recursive: true })
    await this._git(['worktree', 'add', '-b', branch, worktreePath, readiness.head ?? 'HEAD'], { cwd: repoRoot, label: 'git worktree add' })
    const worktree = {
      path: worktreePath,
      branch,
      baseCommit: readiness.head ?? null,
      projectRoot: this.root,
      repoId,
      repoRoot,
      createdAt: nowIso(),
    }
    this._setTaskWorktree(task, repoId, worktree)
    return worktree
  }

  async _describeTaskWorktree(task, worktree = task.worktree) {
    const exists = await fileExists(worktree.path)
    let dirty = null
    let changes = []
    let changesTruncated = false
    let inspectError = null
    if (exists) {
      try {
        const top = path.resolve(await this._git(['rev-parse', '--show-toplevel'], { cwd: worktree.path }))
        const expected = path.resolve(worktree.path)
        const same = process.platform === 'win32'
          ? top.toLowerCase() === expected.toLowerCase()
          : top === expected
        if (!same) throw new Error(`worktree directory is not a git worktree root: ${worktree.path}`)
        const raw = await this._git(['status', '--porcelain', '--untracked-files=all'], { cwd: worktree.path })
        const lines = raw ? raw.split(/\r?\n/).filter(Boolean) : []
        dirty = lines.length > 0
        changes = lines.slice(0, 50)
        changesTruncated = lines.length > 50
      } catch (error) {
        inspectError = errorText(error, 1200)
      }
    }
    return {
      task_id: task.id,
      title: task.title,
      repo_id: worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID,
      task_status: task.status,
      revision: task.revision,
      path: worktree.path,
      branch: worktree.branch,
      base_commit: worktree.baseCommit ?? null,
      directory_exists: exists,
      dirty,
      ...(changes.length > 0 ? { changes } : {}),
      changes_truncated: changesTruncated,
      integrated: Boolean(worktree.integratedAt),
      integrated_at: worktree.integratedAt ?? null,
      removed: Boolean(worktree.removedAt),
      removed_at: worktree.removedAt ?? null,
      cleanup_error: worktree.cleanupError ?? null,
      cleanup_commit: worktree.cleanupCommit ?? null,
      can_cleanup: !['active', 'delivering'].includes(task.status),
      ...(inspectError ? { inspect_error: inspectError } : {}),
    }
  }

  async _discardTaskWorktree(task, repoRoot = null) {
    for (const worktree of this._taskWorktrees(task)) {
      const cwd = worktree.repoRoot ?? repoRoot ?? this.root
      try {
        await this._git(['worktree', 'remove', '--force', worktree.path], { cwd, label: 'discard unclaimed task worktree' })
      } catch {
        // A leftover ignored directory is visible to the user and will not be treated as an active claim.
      }
      try {
        await this._git(['branch', '-D', worktree.branch], { cwd, label: 'discard unclaimed task branch' })
      } catch {
        // The branch was never created or is already gone.
      }
    }
    delete task.worktree
    delete task.extra_worktrees
  }

  _integrationReworkTarget(task, index) {
    return reworkTargetForIntegration(task.steps, index)
  }

  async _commitTaskWorktree(task, message = `superteam: ${task.id} ${task.title}`, worktree = task.worktree) {
    let unmerged = ''
    try {
      unmerged = await this._git(['diff', '--name-only', '--diff-filter=U'], { cwd: worktree.path })
    } catch {
      unmerged = ''
    }
    if (unmerged) {
      const files = unmerged.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      throw new TeamError(
        'UNRESOLVED_CONFLICTS',
        `task ${task.id} still has unresolved conflicts in ${files.join(', ')}; resolve and stage them before completing (the worker or a human must decide, the Host never picks a side)`,
      )
    }
    await this._git(['add', '-A'], { cwd: worktree.path, label: 'git add task worktree' })
    const staged = await this._git(['status', '--porcelain'], { cwd: worktree.path })
    if (!staged) return false
    await this._git([
      '-c', 'user.name=Superteam',
      '-c', 'user.email=superteam@local',
      'commit', '--no-verify', '-m', message,
    ], { cwd: worktree.path, label: 'git commit task worktree' })
    return true
  }

  async _runIntegrationCommand(command, cwd, timeoutMs) {
    try {
      const result = await execAsync(command, {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: process.env,
      })
      return { ok: true, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
    } catch (error) {
      const output = `${error?.stdout ?? ''}${error?.stderr ?? ''}${error?.message ?? String(error)}`
      return { ok: false, output }
    }
  }

  _mergeQueueFile(repoId) {
    return path.join(this.mergeQueueDir, `${repoId}.json`)
  }

  async _readMergeQueueUnsafe(repoId) {
    const raw = await this._readJson(this._mergeQueueFile(repoId), () => null)
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.entries)) {
      return { schemaVersion: 1, repoId, updatedAt: null, entries: [] }
    }
    return {
      schemaVersion: 1,
      repoId,
      updatedAt: raw.updatedAt ?? null,
      entries: raw.entries.filter(entry => entry && typeof entry === 'object' && typeof entry.id === 'string'),
    }
  }

  async _writeMergeQueueUnsafe(repoId, queue) {
    queue.repoId = repoId
    queue.updatedAt = nowIso()
    queue.entries = queue.entries.slice(-200)
    await this._writeJson(this._mergeQueueFile(repoId), queue)
  }

  async _checkpointTaskWorktrees(config, task, index) {
    const checkpoints = []
    for (const worktree of this._taskWorktrees(task)) {
      if (worktree.integratedAt) continue
      const at = nowIso()
      const message = `superteam checkpoint: ${task.id} step ${index + 1} ${worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID}`
      try {
        const committed = await this._commitTaskWorktree(task, message, worktree)
        const head = await this._git(['rev-parse', 'HEAD'], { cwd: worktree.path })
        const checkpoint = {
          at,
          step_index: index,
          repo_id: worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID,
          committed,
          commit: head,
          branch: worktree.branch,
        }
        worktree.checkpoints = [...(worktree.checkpoints ?? []), checkpoint].slice(-100)
        worktree.lastCheckpoint = head
        checkpoints.push(checkpoint)
      } catch (error) {
        checkpoints.push({
          at,
          step_index: index,
          repo_id: worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID,
          committed: false,
          branch: worktree.branch,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return checkpoints
  }

  async _enqueueIntegrationUnsafe(config, task, worktree) {
    const repoId = worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID
    const repoDef = this._resolveRepoId(config, repoId, { allowDisabled: true })
    const repoRoot = this._repoRoot(repoDef)
    await this._commitTaskWorktree(task, `superteam: ${task.id} ${task.title}`, worktree)
    const taskHead = await this._git(['rev-parse', 'HEAD'], { cwd: worktree.path })
    const mainBefore = await this._git(['rev-parse', 'HEAD'], { cwd: repoRoot })
    const queue = await this._readMergeQueueUnsafe(repoId)
    const existing = queue.entries.find(entry => entry.taskId === task.id
      && entry.branch === worktree.branch
      && entry.taskHead === taskHead
      && ['queued', 'retry'].includes(entry.status))
    if (existing) return { queue, entry: existing, reused: true }
    const entry = {
      id: `Q-${task.id}-${randomUUID().slice(0, 8)}`,
      repoId,
      taskId: task.id,
      branch: worktree.branch,
      taskHead,
      taskBaseCommit: worktree.baseCommit ?? null,
      worktreePath: worktree.path,
      mainBeforeEnqueue: mainBefore,
      status: 'queued',
      attempt: 1,
      enqueuedAt: nowIso(),
    }
    queue.entries.push(entry)
    await this._writeMergeQueueUnsafe(repoId, queue)
    await this._appendEvent({
      event: 'merge_queue_enqueued',
      taskId: task.id,
      repoId,
      queueEntryId: entry.id,
      branch: entry.branch,
      taskHead,
      taskBaseCommit: entry.taskBaseCommit,
      mainBefore,
    })
    return { queue, entry, reused: false }
  }

  async _integrateWorktreeFromQueueUnsafe(config, task, worktree, repoDef, entry) {
    const repoRoot = this._repoRoot(repoDef)
    const repoId = repoDef.id
    const mainBefore = await this._git(['rev-parse', 'HEAD'], { cwd: repoRoot })
    let mainBranch
    try {
      mainBranch = await this._git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: repoRoot, code: 'INTEGRATION_UNAVAILABLE', label: 'read main branch' })
    } catch (error) {
      throw new TeamError('INTEGRATION_UNAVAILABLE', `cannot determine the main branch of repository ${repoId}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const branchHead = await this._git(['rev-parse', 'HEAD'], { cwd: worktree.path })
    const integrationId = randomUUID().slice(0, 8)
    const integrationPath = path.join(this.dir, 'worktrees', `_merge-${repoId}-${task.id}-${integrationId}`)
    let created = false
    try {
      await this._ensureWorktreeExclude(repoRoot)
      await fs.mkdir(path.dirname(integrationPath), { recursive: true })
      await this._git(['worktree', 'add', '--detach', integrationPath, mainBefore], {
        cwd: repoRoot,
        label: 'git isolated merge worktree',
      })
      created = true
      let mergeCommit
      try {
        await this._git(['-c', 'user.name=Superteam', '-c', 'user.email=superteam@local', 'merge', '--no-ff', '--no-edit', branchHead], {
          cwd: integrationPath,
          label: 'git merge task branch',
        })
        mergeCommit = await this._git(['rev-parse', 'HEAD'], { cwd: integrationPath })
      } catch (error) {
        let conflictFiles = []
        let conflictSummary = ''
        try {
          const names = await this._git(['diff', '--name-only', '--diff-filter=U'], { cwd: integrationPath })
          conflictFiles = names ? names.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
        } catch {
          conflictFiles = []
        }
        try {
          conflictSummary = await this._git(['status', '--porcelain=v1'], { cwd: integrationPath })
        } catch {
          conflictSummary = ''
        }
        try {
          await this._git(['merge', '--abort'], { cwd: integrationPath })
        } catch {
          // The temporary worktree is removed below; main is untouched either way.
        }
        const wrapped = new TeamError(
          'INTEGRATION_CONFLICT',
          `merging ${task.id} (${repoId}/${worktree.branch}) into ${mainBranch} conflicted on ${conflictFiles.length > 0 ? conflictFiles.join(', ') : 'tracked files'}; main was not changed.`,
        )
        wrapped.details = {
          stage: 'merge',
          main_before: mainBefore,
          merge_clean: false,
          repo_id: repoId,
          branch: worktree.branch,
          worktree_path: worktree.path,
          conflict_files: conflictFiles,
          conflict_summary: stableOutput(`${conflictSummary}\n${error instanceof Error ? error.message : String(error)}`.trim(), 4000),
          output: stableOutput(`${conflictSummary}\n${error instanceof Error ? error.message : String(error)}`.trim(), 6000),
        }
        throw wrapped
      }
      let regression = { ok: true, output: '' }
      const integrationCommand = repoDef.integrationCommand?.trim() ?? ''
      if (integrationCommand) {
        try {
          regression = await this._runIntegrationCommand(integrationCommand, integrationPath, repoDef.integrationTimeoutMs ?? config.settings.integrationTimeoutMs)
        } catch (error) {
          regression = { ok: false, output: error instanceof Error ? error.message : String(error) }
        }
        if (!regression.ok) {
          const wrapped = new TeamError(
            'INTEGRATION_REGRESSION_FAILED',
            `integration regression failed for ${task.id} (${repoId}) after merging ${worktree.branch} into ${mainBranch}; main was not changed.`,
          )
          wrapped.details = {
            stage: 'regression',
            main_before: mainBefore,
            merge_clean: true,
            merge_candidate: mergeCommit,
            output: stableOutput(regression.output, 6000),
            repo_id: repoId,
            branch: worktree.branch,
            worktree_path: worktree.path,
            conflict_files: [],
          }
          throw wrapped
        }
      }
      const mainNow = await this._git(['rev-parse', 'HEAD'], { cwd: repoRoot })
      if (mainNow !== mainBefore) {
        const wrapped = new TeamError(
          'INTEGRATION_MAIN_MOVED',
          `main HEAD of ${repoId} moved from ${mainBefore} to ${mainNow} while ${task.id} was being validated; main was not changed by this attempt.`,
        )
        wrapped.details = {
          stage: 'publish',
          main_before: mainBefore,
          merge_clean: true,
          merge_candidate: mergeCommit,
          repo_id: repoId,
          branch: worktree.branch,
          worktree_path: worktree.path,
          conflict_files: [],
          output: `main moved: ${mainBefore} -> ${mainNow}`,
        }
        throw wrapped
      }
      try {
        // Fast-forward the real main worktree so files match the ref, while
        // allowing unrelated local changes to stay in place. Git refuses the
        // fast-forward if local changes would be overwritten; in that case
        // HEAD stays at mainBefore and main is not partially polluted.
        await this._git(['merge', '--ff-only', '--no-edit', mergeCommit], {
          cwd: repoRoot,
          code: 'INTEGRATION_MAIN_DIRTY',
          label: 'fast-forward main after successful isolated integration',
        })
      } catch (error) {
        const wrapped = new TeamError(
          'INTEGRATION_MAIN_MOVED',
          `main ${mainBranch} of ${repoId} could not be fast-forwarded for ${task.id}; local changes may conflict with the merged files and main was left unchanged: ${error instanceof Error ? error.message : String(error)}`,
        )
        wrapped.details = {
          stage: 'publish',
          main_before: mainBefore,
          merge_clean: true,
          merge_candidate: mergeCommit,
          repo_id: repoId,
          branch: worktree.branch,
          worktree_path: worktree.path,
          conflict_files: [],
          output: error instanceof Error ? error.message : String(error),
        }
        throw wrapped
      }
      const integratedAt = nowIso()
      const outputText = String(regression.output ?? '')
      const artifactName = `integration-success-${repoId}-${fileStamp(integratedAt)}.log`
      const artifact = await this._writeTaskArtifact(task.id, artifactName, outputText)
      return {
        repo_id: repoId,
        merged: true,
        strategy: 'serial-merge-queue',
        main_branch: mainBranch,
        base_commit: mainBefore,
        task_base_commit: worktree.baseCommit ?? entry.taskBaseCommit ?? null,
        task_head: branchHead,
        merge_commit: mergeCommit,
        command: integrationCommand,
        output_path: artifact.path,
        output_bytes: artifact.bytes,
        at: integratedAt,
        worktree_path: worktree.path,
        branch: worktree.branch,
        queue_entry_id: entry.id,
        isolated_worktree: integrationPath,
        main_worktree_clean_required: false,
      }
    } finally {
      if (created) {
        try {
          await this._git(['worktree', 'remove', '--force', integrationPath], { cwd: repoRoot, label: 'git isolated merge cleanup' })
        } catch {
          // A leftover ignored directory is visible to the user and never pollutes main.
        }
      }
    }
  }

  _recordRepoIntegration(task, result) {
    const repos = (Array.isArray(task.integration?.repos) ? task.integration.repos : [])
      .filter(item => item.repo_id !== result.repo_id)
    repos.push(result)
    const primary = repos[0] ?? result
    task.integration = {
      merged: this._taskWorktrees(task).every(worktree => Boolean(worktree.integratedAt)),
      strategy: 'serial-merge-queue',
      repo_id: primary.repo_id,
      base_commit: primary.base_commit ?? null,
      merge_commit: primary.merge_commit ?? null,
      command: primary.command ?? '',
      output_path: primary.output_path ?? null,
      output_bytes: primary.output_bytes ?? null,
      at: primary.at ?? nowIso(),
      repos,
    }
    return task.integration
  }

  _reworkTaskAfterQueueFailureUnsafe(config, state, task, failure) {
    if (!task || ['delivered', 'cancelled'].includes(task.status)) return
    const target = reworkTargetForIntegration(task.steps, Math.max(0, task.steps.length - 1))
    task.status = 'pending'
    task.currentIndex = target
    task.assignee_role = task.steps[target] ?? task.assignee_role ?? null
    task.assignee_employee_uid = task.step_assignees?.[target] ?? null
    task.active = null
    task.gate = null
    task.feedback.push({
      at: failure.at,
      fromRole: 'integrator',
      toRole: task.steps[target],
      kind: 'integration',
      summary: `合并队列处理 ${task.id} 失败（${failure.code}）：${failure.message}`,
      evidence: stableOutput([
        failure.conflict_files?.length ? `conflict files: ${failure.conflict_files.join(', ')}` : '',
        failure.conflict_summary ?? '',
        failure.output ?? '',
      ].filter(Boolean).join('\n'), 3000),
    })
    clearResultsFrom(task, target)
    this._recordTaskFailure(task)
    task.updatedAt = failure.at
  }

  async _drainMergeQueueUnsafe(config, state, repoId, currentTaskId = null) {
    const queue = await this._readMergeQueueUnsafe(repoId)
    const results = []
    for (const entry of queue.entries) {
      if (!['queued', 'retry'].includes(entry.status)) continue
      const task = state.tasks.find(item => item.id === entry.taskId) ?? null
      const worktree = task ? this._taskWorktrees(task).find(item => item.branch === entry.branch) ?? null : null
      if (!task || !worktree) {
        entry.status = 'failed'
        entry.finishedAt = nowIso()
        entry.failure = { code: 'INTEGRATION_TASK_MISSING', message: `queue entry ${entry.id} references missing task/branch ${entry.taskId}/${entry.branch}` }
        await this._writeMergeQueueUnsafe(repoId, queue)
        results.push({ ok: false, entry, failure: entry.failure })
        continue
      }
      if (worktree.integratedAt) {
        entry.status = 'merged'
        entry.finishedAt = entry.finishedAt ?? nowIso()
        await this._writeMergeQueueUnsafe(repoId, queue)
        continue
      }
      const repoDef = this._resolveRepoId(config, repoId, { allowDisabled: true })
      entry.startedAt = nowIso()
      entry.attempt = Number.isInteger(entry.attempt) ? entry.attempt + 1 : 1
      try {
        const result = await this._integrateWorktreeFromQueueUnsafe(config, task, worktree, repoDef, entry)
        entry.status = 'merged'
        entry.finishedAt = result.at
        entry.integration = result
        delete entry.failure
        worktree.integratedAt = result.at
        worktree.integratedCommit = result.merge_commit
        worktree.finalCommit = result.merge_commit
        worktree.queueEntryId = entry.id
        this._recordRepoIntegration(task, result)
        await this._writeMergeQueueUnsafe(repoId, queue)
        await this._appendEvent({
          event: 'merge_queue_merged',
          taskId: task.id,
          repoId,
          queueEntryId: entry.id,
          baseCommit: result.base_commit,
          taskBaseCommit: result.task_base_commit,
          mergeCommit: result.merge_commit,
          branch: result.branch,
        })
        results.push({ ok: true, entry, taskId: task.id, result })
      } catch (error) {
        const code = error instanceof TeamError ? error.code : 'INTEGRATION_FAILED'
        const details = error instanceof TeamError && error.details ? error.details : {}
        const at = nowIso()
        const failureOutput = details.output === undefined || details.output === null ? '' : String(details.output)
        const artifact = await this._writeTaskArtifact(task.id, `merge-queue-failure-${fileStamp(at)}.log`, failureOutput)
        const failure = {
          at,
          code,
          message: error instanceof Error ? error.message : String(error),
          stage: details.stage ?? 'integration',
          repo_id: details.repo_id ?? repoId,
          output_path: artifact.path,
          output_bytes: artifact.bytes,
          output: stableOutput(failureOutput, 6000),
          main_before: details.main_before ?? null,
          merge_candidate: details.merge_candidate ?? null,
          merge_clean: details.merge_clean ?? null,
          branch: details.branch ?? worktree.branch,
          worktree_path: details.worktree_path ?? worktree.path,
          conflict_files: Array.isArray(details.conflict_files) ? [...details.conflict_files] : [],
          conflict_summary: details.conflict_summary ?? null,
          queue_entry_id: entry.id,
          main_changed: false,
        }
        entry.status = 'failed'
        entry.finishedAt = at
        entry.failure = failure
        if (task.id !== currentTaskId && !['delivered', 'cancelled'].includes(task.status)) {
          task.integrationFailures = [...(task.integrationFailures ?? []), failure]
          this._reworkTaskAfterQueueFailureUnsafe(config, state, task, failure)
        }
        await this._writeMergeQueueUnsafe(repoId, queue)
        await this._appendEvent({
          event: 'merge_queue_failed',
          taskId: task.id,
          repoId,
          queueEntryId: entry.id,
          code,
          stage: failure.stage,
          conflictFiles: failure.conflict_files,
          mainBefore: failure.main_before,
          mainChanged: false,
        })
        results.push({ ok: false, entry, taskId: task.id, failure })
      }
    }
    return results
  }

  async _integrateTask(config, state, task) {
    const worktrees = this._taskWorktrees(task).filter(worktree => !worktree.integratedAt)
    if (worktrees.length === 0) return task.integration ?? null
    const repoIds = []
    for (const worktree of worktrees) {
      const repoId = worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID
      if (!repoIds.includes(repoId)) repoIds.push(repoId)
      try {
        await this._enqueueIntegrationUnsafe(config, task, worktree)
      } catch (error) {
        const wrapped = new TeamError(
          error instanceof TeamError && ['INTEGRATION_CONFLICT', 'UNRESOLVED_CONFLICTS'].includes(error.code)
            ? error.code
            : 'INTEGRATION_COMMIT_FAILED',
          `committing/enqueueing ${task.id} worktree (${repoId}) failed: ${error instanceof Error ? error.message : String(error)}`,
        )
        wrapped.details = {
          stage: 'commit',
          main_before: null,
          repo_id: repoId,
          branch: worktree.branch,
          worktree_path: worktree.path,
          conflict_files: [],
          output: error instanceof Error ? error.message : String(error),
        }
        throw wrapped
      }
    }
    const failures = []
    for (const repoId of repoIds) {
      const results = await this._drainMergeQueueUnsafe(config, state, repoId, task.id)
      for (const outcome of results) {
        if (!outcome.ok && outcome.taskId === task.id) failures.push(outcome.failure)
      }
    }
    if (failures.length > 0) {
      const first = failures[0]
      const wrapped = new TeamError(first.code, first.message)
      wrapped.details = {
        stage: first.stage,
        main_before: first.main_before,
        merge_clean: first.merge_clean,
        output: first.output,
        repo_id: first.repo_id,
        branch: first.branch,
        worktree_path: first.worktree_path,
        conflict_files: first.conflict_files,
        conflict_summary: first.conflict_summary,
        queue_entry_id: first.queue_entry_id,
      }
      throw wrapped
    }
    if (!this._taskWorktrees(task).every(worktree => Boolean(worktree.integratedAt))) {
      throw new TeamError('INTEGRATION_PENDING', `task ${task.id} still has repository worktrees waiting in the merge queue`)
    }
    return task.integration ?? null
  }

  async mergeQueueStatus(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const repos = this._repos(config)
      const repoId = args.repo_id === undefined || args.repo_id === null || args.repo_id === ''
        ? null
        : this._resolveRepoId(config, args.repo_id, { allowDisabled: true }).id
      const queues = []
      for (const repo of repos) {
        if (repoId && repo.id !== repoId) continue
        const queue = await this._readMergeQueueUnsafe(repo.id)
        queues.push({
          repo_id: repo.id,
          updated_at: queue.updatedAt,
          entries: queue.entries.slice(-50).map(entry => ({
            id: entry.id,
            task_id: entry.taskId,
            branch: entry.branch,
            status: entry.status,
            attempt: entry.attempt,
            enqueued_at: entry.enqueuedAt,
            started_at: entry.startedAt ?? null,
            finished_at: entry.finishedAt ?? null,
            task_base_commit: entry.taskBaseCommit ?? null,
            task_head: entry.taskHead ?? null,
            base_commit: entry.integration?.base_commit ?? entry.failure?.main_before ?? null,
            merge_commit: entry.integration?.merge_commit ?? entry.failure?.merge_candidate ?? null,
            failure: entry.failure ? {
              code: entry.failure.code,
              stage: entry.failure.stage,
              message: entry.failure.message,
              conflict_files: entry.failure.conflict_files ?? [],
              conflict_summary: entry.failure.conflict_summary ?? null,
              output_path: entry.failure.output_path ?? null,
            } : null,
          })),
        })
      }
      return { integration: 'merge-queue', queues }
    })
  }

  async employeeClaim(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const employees = await this.ledger.readAllEmployees()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      if (!employee.enabled) throw new TeamError('EMPLOYEE_DISABLED', `employee ${employee.uid} ${employee.name} is disabled`)
      if (!employeeUsesSeat(employee)) {
        throw new TeamError('EMPLOYEE_WAKE_DISABLED', `employee ${employee.uid} ${employee.name} does not have autonomous wake or direct-chat dispatch enabled; the PM dispatches their workers`)
      }
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_CHAT', `this session is not the direct chat for employee ${employee.uid}`)
      }
      const busySeat = state.tasks.find(task => task.status === 'active'
        && task.active?.kind === 'work'
        && task.active?.claimant === 'employee-seat'
        && (task.active?.seatSessionId === sessionId || task.active?.employeeUid === employee.uid))
      if (busySeat) {
        throw new TeamError('EMPLOYEE_SEAT_BUSY', `employee ${employee.uid} is already executing ${busySeat.id}; finish that step before claiming another`)
      }
      const blockingMail = (await this.ledger.readEmployeeMail(employee.uid))
        .filter(employeeMailBlocksWork)
      if (blockingMail.length > 0) {
        throw new TeamError('MAILBOX_PENDING', `employee ${employee.uid} ${employee.name} has ${blockingMail.length} mail item(s) awaiting confirmation; use superteam_mailbox(action="list"), action="read" and action="ack" before claiming work`)
      }
      const running = state.tasks.filter(task => ['active', 'delivering'].includes(task.status))
      const baseReadiness = await this._parallelReadiness(config, state)
      const iteration = await this._readIterationStateUnsafe(config)
      const versions = await this._listVersionsUnsafe()
      const candidate = this._employeeCandidate(config, state, employee, baseReadiness, (task) => this._versionPendingTaskAllowed(task, state, iteration, versions))
      if (!candidate.task) {
        if (iteration.state === 'paused' && state.tasks.some(task => task.status === 'pending' && task.version_id && this._employeeCanWorkTask(config, employee, task))) {
          throw new TeamError('ITERATION_PAUSED', 'iteration is paused; version-linked pending tasks cannot be claimed until the user resumes autonomy')
        }
        const blocking = running[0] ?? null
        const reason = candidate.reason === 'capacity' && blocking
          ? `task ${blocking.id} is still ${blocking.status}; no parallel slot is available for this employee`
          : candidate.reason === 'order'
            ? 'the next pending step belongs to another employee or role'
            : 'there is no pending work step this employee can claim now'
        throw new TeamError('NO_EMPLOYEE_WORK', reason)
      }
      const task = candidate.task
      const roleId = task.steps[task.currentIndex]
      if (!config.roles[roleId]?.assignable) throw new TeamError('ROLE_NOT_ASSIGNABLE', `role ${roleId} cannot execute task steps`)
      await this._assertVersionTaskClaimableUnsafe(config, state, task)
      const repoDefs = this._taskRepoIds(task).map(id => this._resolveRepoId(config, id))
      const repoDef = repoDefs[0]
      const worktreeReadiness = await this._worktreeReadiness(repoDef)
      const worktreeReadinesses = []
      for (const candidateRepo of repoDefs) {
        worktreeReadinesses.push({
          repo: candidateRepo,
            readiness: candidateRepo.id === repoDef.id ? worktreeReadiness : await this._worktreeReadiness(candidateRepo),
        })
      }
      let effectiveMax = candidate.effectiveMax
      if (baseReadiness.requested > 1 && repoDefs.some(item => !(item.integrationCommand ?? '').trim())) effectiveMax = 1
      const createdWorktree = !task.worktree
      for (const entry of worktreeReadinesses) {
        if (!entry.readiness.supported) {
          throw new TeamError('WORKTREE_UNAVAILABLE', `employee task work repository ${entry.repo.id} requires a git repository worktree: ${entry.readiness.reason ?? 'git worktree isolation is unavailable'}`)
        }
        if (!this._findTaskWorktree(task, entry.repo.id) && !entry.readiness.available) {
          throw new TeamError('WORKTREE_UNAVAILABLE', `employee task work repository ${entry.repo.id} requires an isolated worktree, but ${entry.readiness.reason ?? 'git worktree isolation is unavailable'}`)
        }
      }
      try {
        for (const entry of worktreeReadinesses) {
          await this._ensureTaskWorktree(task, entry.readiness, entry.repo)
        }
      } catch (error) {
        if (createdWorktree) await this._discardTaskWorktree(task)
        if (error instanceof TeamError) throw error
        throw new TeamError('WORKTREE_UNAVAILABLE', `cannot start isolated employee work: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (running.length >= effectiveMax) {
        throw new TeamError('NO_EMPLOYEE_WORK', 'no parallel slot is available for this employee')
      }
      const lockInfo = this._checkWriteAndResourceLocks(config, state, task)
      const token = randomUUID()
      const at = nowIso()
      const attempt = task.failures + 1
      const workerName = sanitizeWorkerName(roleId, task.id, attempt)
      const resolvedModel = this._modelForStep(config, task, task.currentIndex, employee)
      const leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
      task.active = {
        kind: 'work',
        token,
        index: task.currentIndex,
        role: roleId,
        employeeUid: employee.uid,
        employeeName: employee.name,
        attempt,
        workerName,
        startedAt: at,
        claimedAt: at,
        heartbeatAt: at,
        leaseExpiresAt,
        claimant: 'employee-seat',
        seatSessionId: sessionId,
        worktreePath: task.worktree?.path ?? null,
        repoId: repoDef.id,
        baseCommit: task.worktree?.baseCommit ?? worktreeReadiness.head ?? null,
        model: resolvedModel,
      }
      task.status = 'active'
      task.assignee_role = roleId
      task.assignee_employee_uid = employee.uid
      task.updatedAt = at
      let instructionBase
      try {
        instructionBase = await this._prepareWorkPacket(config, task)
        await this.ledger.rememberEmployeeSession(employee.uid, sessionId)
        await this._saveState(config, state)
      } catch (error) {
        if (createdWorktree) await this._discardTaskWorktree(task)
        throw error
      }
      const instruction = `${instructionBase}\n\n【员工自主执行】\n你是员工「${employee.name}」（${employee.uid}）绑定的自主执行席位，不是 PM 派出的临时子代理。当前步骤岗位是「${roleId}」；请按上面的任务目标、验收标准、职责范围和反馈完成当前步骤。不创建任务、不改步骤、不改优先级、不替 PM 交付。完成后必须调用 superteam_employee_work(action="complete", task_id="${task.id}", token="${token}", expected_revision=${task.revision}, outcome="done"|"changes"|"retry"|"blocked", summary=..., evidence=..., risks=..., memory_note=...)。memory_note 必传：写 1–2 条真实可复用的非敏感工作教训，没有就传 "none"；漏传会被拒绝。summary/evidence 必须是你真实做过和验证过的内容；不要伪造测试结果。`
      await this._appendEvent({ event: 'employee_claimed', taskId: task.id, role: roleId, employeeUid: employee.uid, stepIndex: task.currentIndex, attempt, workerName })
      return {
        kind: 'work',
        claimed_by: 'employee-seat',
        task_id: task.id,
        revision: task.revision,
        repo_id: repoDef.id,
        repo_ids: [...repoDefs.map(item => item.id)],
        repo_path: repoDef.path,
        role: roleId,
        employee_uid: employee.uid,
        employee_name: employee.name,
        step_index: task.currentIndex,
        step_number: task.currentIndex + 1,
        step_total: task.steps.length,
        token,
        worker_name: workerName,
        model: resolvedModel,
        handoff_path: task.active.handoffPath,
        instruction,
        worktree_path: task.worktree?.path ?? null,
        worktree_branch: task.worktree?.branch ?? null,
        worktrees: this._taskWorktrees(task).map(worktree => ({
          repo_id: worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID,
          path: worktree.path,
          branch: worktree.branch,
          base_commit: worktree.baseCommit ?? null,
        })),
        base_commit: task.active.baseCommit ?? null,
        parallel: {
          requested: baseReadiness.requested,
          effective_max: effectiveMax,
          isolated: Boolean(task.worktree),
          ...(baseReadiness.reason && baseReadiness.requested > 1 ? { fallback: baseReadiness.reason } : {}),
        },
        write_scope_mode: lockInfo?.writeScopeMode ?? config.settings.writeScopeMode,
        overlapping_write_scopes: lockInfo?.overlaps ?? [],
        exclusive_scopes: [...(task.exclusive_scopes ?? [])],
      }
    })
  }

  async complete(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const activeTask = state.tasks.find(item => item.id === taskId)
      if (activeTask?.active?.kind === 'work' && activeTask.active?.claimant === 'employee-seat') {
        throw new TeamError('EMPLOYEE_SEAT_ACTIVE', `task ${taskId} is being executed by its autonomous employee seat; the seat must call superteam_employee_work(action="complete"), not the PM`)
      }
      return this._completeUnsafe(config, state, args)
    })
  }

  async employeeComplete(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const employees = await this.ledger.readAllEmployees()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_CHAT', `this session is not the direct chat for employee ${employee.uid}`)
      }
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status !== 'active' || task.active?.kind !== 'work'
        || task.active?.claimant !== 'employee-seat' || task.active?.employeeUid !== employee.uid
        || !employee.roles.includes(task.active?.role)
        || task.active?.seatSessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_SEAT_CLAIM', `task ${taskId} is not an active autonomous claim owned by employee ${employee.uid}`)
      }
      return this._completeUnsafe(config, state, args)
    })
  }

  async interruptEmployeeWork(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      if (args.sessionId) await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      const reason = assertString(args.reason, 'reason', { required: false, max: 1000 })
      const task = state.tasks.find(item => item.status === 'active' && item.active?.kind === 'work' && item.active?.employeeUid === employee.uid)
      if (!task) {
        throw new TeamError('NO_ACTIVE_EMPLOYEE_WORK', `employee ${employee.uid} (${employee.name}) has no active work step to interrupt`)
      }
      this._assertTaskRevision(task, args.expected_revision)
      const active = task.active
      const at = nowIso()
      const stepIndex = active.index ?? task.currentIndex
      const stepRole = task.steps[stepIndex] ?? active.role
      task.interruptions = [
        ...(task.interruptions ?? []),
        {
          at,
          employeeUid: employee.uid,
          employeeName: employee.name,
          role: stepRole,
          stepIndex,
          by: 'user',
          reason: reason || '用户强制拉会',
          workerName: active.workerName ?? null,
          workerSessionId: active.workerSessionId ?? null,
          claimant: active.claimant ?? 'pm',
          seatSessionId: active.seatSessionId ?? null,
        },
      ]
      task.feedback.push({
        at,
        fromRole: 'user',
        toRole: stepRole,
        kind: 'interrupted',
        summary: reason || '用户强制拉会，当前步骤被中断，尚未完成。',
        evidence: '',
      })
      task.status = 'needs_human'
      task.gate = {
        question: `用户强制拉会，中断了「${employee.name}（${employee.uid}）」的岗位「${stepRole}」当前步骤 ${stepIndex + 1}/${task.steps.length}。该步骤没有算完成；会后用 superteam_resume 决定重试，或继续挂起/由用户决定取消。`,
        options: ['重试当前步骤', '暂停任务'],
        askedAt: at,
        resumeStatus: 'pending',
        interrupted: true,
      }
      task.active = null
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'employee_work_interrupted',
        taskId: task.id,
        role: stepRole,
        employeeUid: employee.uid,
        stepIndex,
        workerName: active.workerName ?? null,
        claimant: active.claimant ?? 'pm',
      })
      return {
        interrupted: true,
        task_id: task.id,
        revision: task.revision,
        role: stepRole,
        employee_uid: employee.uid,
        employee_name: employee.name,
        status: task.status,
        gate: task.gate,
        active: {
          kind: 'work',
          role: stepRole,
          employee_uid: employee.uid,
          employee_name: employee.name,
          step_index: stepIndex,
          worker_name: active.workerName ?? null,
          worker_session_id: active.workerSessionId ?? null,
          seat_session_id: active.seatSessionId ?? null,
          worktree_path: task.worktree?.path ?? null,
          worktree_branch: task.worktree?.branch ?? null,
          claimant: active.claimant ?? 'pm',
        },
      }
    })
  }

  async getActiveWorkerForControl(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const { office } = await this._ensureOfficeUnsafe(config, sessionId)
      this._assertPrimarySession(office, sessionId)
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status === 'cancelled') throw new TeamError('TASK_CANCELLED', `task ${taskId} was cancelled by its version and cannot be changed`)
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step`)
      }
      const roleId = task.active.role ?? task.steps[task.currentIndex]
      const role = config.roles[roleId]
      const employees = await this.ledger.readAllEmployees()
      const employee = employees.find(item => item.uid === task.active.employeeUid) ?? null
      return {
        task_id: task.id,
        revision: task.revision,
        title: task.title,
        role: roleId,
        role_name: role?.name ?? roleId,
        employee_uid: task.active.employeeUid ?? null,
        employee_name: task.active.employeeName ?? employee?.name ?? null,
        claimant: task.active.claimant ?? 'pm',
        worker_name: task.active.workerName ?? null,
        worker_session_id: task.active.workerSessionId ?? null,
        seat_session_id: task.active.seatSessionId ?? null,
        worktree_path: task.worktree?.path ?? null,
        worktree_branch: task.worktree?.branch ?? null,
        base_commit: task.active.baseCommit ?? task.worktree?.baseCommit ?? null,
        model: task.active.model ?? this._modelForStep(config, task, task.currentIndex, employee),
        metrics: task.active.metrics ?? null,
        step_index: task.currentIndex,
        started_at: task.active.startedAt ?? null,
        dispatched_at: task.active.dispatchedAt ?? null,
        heartbeat_at: task.active.heartbeatAt ?? null,
        lease_expires_at: task.active.leaseExpiresAt ?? null,
      }
    })
  }

  async requeueActiveWork(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const reason = assertString(args.reason, 'reason', { required: false, max: 1000 })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      this._assertTaskRevision(task, args.expected_revision)
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step to requeue`)
      }
      const roleId = task.active.role ?? task.steps[task.currentIndex]
      const at = nowIso()
      task.active = null
      this._recordTaskFailure(task)
      task.status = task.failures >= config.settings.maxFailures ? 'needs_human' : 'pending'
      task.gate = task.status === 'needs_human'
        ? {
            question: `任务 ${task.id} 连续 ${task.failures} 次未完成步骤 ${roleId}。最近原因：${reason || 'PM 重新排队卡住的 worker'}`,
            options: ['再试一次', '暂停任务'],
            askedAt: at,
            resumeStatus: 'pending',
          }
        : null
      task.feedback.push({
        at,
        fromRole: 'pm',
        toRole: roleId,
        kind: 'retry',
        summary: reason || 'PM 重新排队卡住/超时的 worker，保留当前工作区现场。',
        evidence: task.worktree ? `worktree: ${task.worktree.path} (${task.worktree.branch})` : '',
      })
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'worker_requeued',
        taskId: task.id,
        role: roleId,
        failures: task.failures,
        status: task.status,
        reason: reason || null,
      })
      return {
        task_id: task.id,
        revision: task.revision,
        status: task.status,
        current_role: task.status === 'needs_human' ? null : task.steps[task.currentIndex],
        failures: task.failures,
        needs_human: task.status === 'needs_human',
        gate: task.gate,
        worktree_path: task.worktree?.path ?? null,
      }
    })
  }

  async heartbeatActiveWork(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      this._assertTaskRevision(task, args.expected_revision)
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step to heartbeat`)
      }
      const at = nowIso()
      task.active.heartbeatAt = at
      task.active.leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'worker_heartbeat',
        taskId: task.id,
        role: task.active.role ?? task.steps[task.currentIndex],
        leaseExpiresAt: task.active.leaseExpiresAt,
      })
      return {
        task_id: task.id,
        revision: task.revision,
        heartbeat_at: task.active.heartbeatAt,
        lease_expires_at: task.active.leaseExpiresAt,
      }
    })
  }

  async activeWorkerMetricTargets() {
    return this._lock(async () => {
      const { state } = await this._initUnsafe()
      return state.tasks.filter(task => task.status === 'active' && task.active?.kind === 'work')
        .map(task => ({
          task_id: task.id,
          role: task.active.role ?? task.steps[task.currentIndex],
          worker_session_id: task.active.workerSessionId ?? null,
          seat_session_id: task.active.seatSessionId ?? null,
        }))
    })
  }

  async recordWorkerMetrics(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const taskId = assertString(args.task_id, 'task_id')
      const metrics = args.metrics && typeof args.metrics === 'object' ? args.metrics : null
      const task = state.tasks.find(item => item.id === taskId)
      if (!task || task.status !== 'active' || task.active?.kind !== 'work') return { updated: false }
      const serialized = JSON.stringify(metrics)
      if (task.active.metrics && JSON.stringify(task.active.metrics) === serialized) return { updated: false }
      task.active.metrics = metrics
      task.updatedAt = nowIso()
      await this._saveState(config, state)
      return { updated: true, task_id: taskId }
    })
  }

  async expireActiveLeases(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const now = Number.isFinite(args.now) ? args.now : Date.now()
      const at = new Date(now).toISOString()
      const expired = []
      for (const task of state.tasks) {
        if (task.status !== 'active' || task.active?.kind !== 'work') continue
        const leaseExpiresAt = task.active.leaseExpiresAt
        const expiresMs = leaseExpiresAt ? Date.parse(leaseExpiresAt) : NaN
        if (!Number.isFinite(expiresMs) || expiresMs > now) continue
        const active = task.active
        const roleId = active.role ?? task.steps[task.currentIndex]
        task.active = null
        this._recordTaskFailure(task)
        task.status = 'needs_human'
        task.gate = {
          question: `任务 ${task.id} 的 worker 租约已于 ${leaseExpiresAt} 过期；已释放 active/serial 资源并保留任务分支。请决定重试、暂停或取消。`,
          options: ['重试当前步骤', '暂停任务'],
          askedAt: at,
          resumeStatus: 'pending',
          lease_expired: true,
        }
        task.feedback.push({
          at,
          fromRole: 'host',
          toRole: roleId,
          kind: 'lease-expired',
          summary: `worker lease expired at ${leaseExpiresAt}; active capacity released, worktree/branch preserved.`,
          evidence: task.worktree ? `worktree: ${task.worktree.path} (${task.worktree.branch})` : '',
        })
        task.updatedAt = at
        expired.push({
          task_id: task.id,
          role: roleId,
          employee_uid: active.employeeUid ?? null,
          employee_name: active.employeeName ?? null,
          step_index: active.index ?? task.currentIndex,
          claimant: active.claimant ?? 'pm',
          worker_name: active.workerName ?? null,
          worker_session_id: active.workerSessionId ?? null,
          seat_session_id: active.seatSessionId ?? null,
          worktree_path: task.worktree?.path ?? null,
          lease_expires_at: leaseExpiresAt,
        })
        await this._appendEvent({
          event: 'worker_lease_expired',
          taskId: task.id,
          role: roleId,
          leaseExpiresAt,
        })
      }
      if (expired.length > 0) await this._saveState(config, state)
      return { expired }
    })
  }

  async dueBudgetSteers(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const now = Number.isFinite(args.now) ? args.now : Date.now()
      const at = new Date(now).toISOString()
      const alerts = []
      for (const task of state.tasks) {
        if (task.status !== 'active' || task.active?.kind !== 'work') continue
        const softMinutes = task.budget?.soft_minutes
        const maxSteps = task.budget?.max_steps
        if (task.active.budgetSteeredAt) continue
        const startedMs = Date.parse(task.active.startedAt ?? '')
        const timeExceeded = Number.isInteger(softMinutes)
          && Number.isFinite(startedMs)
          && now - startedMs >= softMinutes * 60000
        const modelSteps = task.active.metrics?.modelSteps
        const stepsExceeded = Number.isInteger(maxSteps)
          && Number.isFinite(modelSteps)
          && modelSteps >= maxSteps
        if (!timeExceeded && !stepsExceeded) continue
        task.active.budgetSteeredAt = at
        task.updatedAt = at
        alerts.push({
          task_id: task.id,
          role: task.active.role ?? task.steps[task.currentIndex],
          claimant: task.active.claimant ?? 'pm',
          worker_session_id: task.active.workerSessionId ?? null,
          seat_session_id: task.active.seatSessionId ?? null,
          soft_minutes: softMinutes,
          elapsed_minutes: Number.isFinite(startedMs) ? Math.floor((now - startedMs) / 60000) : null,
          max_steps: maxSteps ?? null,
          model_steps: modelSteps ?? null,
          max_output_chars: task.budget.max_output_chars ?? null,
        })
        await this._appendEvent({
          event: 'worker_budget_steered',
          taskId: task.id,
          role: task.active.role ?? task.steps[task.currentIndex],
          softMinutes,
          maxSteps: maxSteps ?? null,
          modelSteps: modelSteps ?? null,
        })
      }
      if (alerts.length > 0) await this._saveState(config, state)
      return { alerts }
    })
  }

  async _completeUnsafe(config, state, args = {}) {
      const taskId = assertString(args.task_id, 'task_id')
      const token = assertString(args.token, 'token')
      const outcome = args.outcome
      if (!['done', 'changes', 'retry', 'blocked'].includes(outcome)) {
        throw new TeamError('INVALID_ARGS', 'outcome must be done, changes, retry, or blocked')
      }
      const summary = assertString(args.summary, 'summary', { max: 12000 })
      const evidence = assertString(args.evidence, 'evidence', { required: false, max: 12000 })
      const risks = assertString(args.risks, 'risks', { required: false, max: 8000 })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step to complete`)
      }
      if (task.active.token !== token) throw new TeamError('TOKEN_MISMATCH', 'the claim token does not match the active step')
      this._assertTaskRevision(task, args.expected_revision)
      if (typeof args.memory_note !== 'string' || !args.memory_note.trim()) {
        throw new TeamError(
          'MEMORY_DECISION_REQUIRED',
          'memory_note is required on complete: pass the worker\'s MEMORY line verbatim, or pass "none" when there is no durable lesson to remember',
        )
      }
      const memoryNote = assertString(args.memory_note, 'memory_note', { max: MAX_MEMORY_NOTE_CHARS })
      const roleId = task.steps[task.currentIndex]
      const at = nowIso()
      const index = task.currentIndex
      const historyEntry = {
        at,
        index,
        role: roleId,
        employee_uid: task.active.employeeUid ?? null,
        employee_name: task.active.employeeName ?? null,
        outcome,
        summary,
        evidence,
        risks,
        claimant: task.active.claimant ?? 'worker',
        workerSessionId: task.active.workerSessionId ?? null,
        seatSessionId: task.active.seatSessionId ?? null,
        baseCommit: task.active.baseCommit ?? null,
        claimedAt: task.active.claimedAt ?? task.active.startedAt ?? null,
        startedAt: task.active.startedAt ?? null,
        dispatchedAt: task.active.dispatchedAt ?? null,
        finishedAt: at,
        durationMs: task.active.startedAt && Number.isFinite(Date.parse(task.active.startedAt))
          ? Math.max(0, Date.parse(at) - Date.parse(task.active.startedAt))
          : null,
        model: task.active.model ?? null,
        metrics: task.active.metrics ?? null,
      }
      task.history.push(historyEntry)
      if (task.active.employeeUid && historyEntry.workerSessionId) {
        await this.ledger.rememberEmployeeSession(task.active.employeeUid, historyEntry.workerSessionId)
      }
      if (task.active.employeeUid && historyEntry.seatSessionId) {
        await this.ledger.rememberEmployeeSession(task.active.employeeUid, historyEntry.seatSessionId)
      }
      let memoryRecorded = false
      if (memoryNote && !NO_VALUE_RE.test(memoryNote)) {
        if (!task.active.employeeUid) throw new TeamError('EMPLOYEE_NOT_FOUND', `task ${taskId} has no employee identity for its memory note`)
        memoryRecorded = await this._appendEmployeeMemory(task.active.employeeUid, memoryNote, taskId)
      }
      const memoryDecision = memoryRecorded ? 'saved' : 'none'
      let nextStatus = task.status
      let nextIndex = index
      let gate = null
      if (outcome === 'done') {
        this._recordTaskSuccess(task)
        const result = {
          outcome: 'done',
          role: roleId,
          employeeUid: task.active.employeeUid ?? null,
          employeeName: task.active.employeeName ?? null,
          summary,
          evidence,
          risks,
          at,
        }
        task.results[String(index)] = result
        if (index + 1 < task.steps.length) {
          nextIndex = index + 1
          nextStatus = 'pending'
        } else {
          nextStatus = 'ready_delivery'
        }
      } else if (outcome === 'changes') {
        this._recordTaskFailure(task)
        const target = reworkTargetForChanges(task.steps, index)
        historyEntry.rework_target = target
        if (task.failures >= config.settings.maxFailures) {
          nextStatus = 'needs_human'
          nextIndex = target
          clearResultsFrom(task, target)
          gate = {
            question: `任务 ${task.id} 连续 ${task.failures} 次未通过评审。最近的评审意见：${summary}`,
            options: ['让团队换一个做法继续', '暂停或取消这个任务', '由用户直接给出新的方向'],
            askedAt: at,
            resumeStatus: 'pending',
          }
          task.feedback.push({ at, fromRole: roleId, toRole: task.steps[target], kind: 'changes', summary, evidence })
        } else {
          nextStatus = 'pending'
          nextIndex = target
          clearResultsFrom(task, target)
          task.feedback.push({ at, fromRole: roleId, toRole: task.steps[target], kind: 'changes', summary, evidence })
        }
      } else if (outcome === 'retry') {
        this._recordTaskFailure(task)
        if (task.failures >= config.settings.maxFailures) {
          nextStatus = 'needs_human'
          gate = {
            question: `任务 ${task.id} 连续 ${task.failures} 次未能完成步骤 ${roleId}。最近的原因：${summary}`,
            options: ['让团队再试一次', '暂停或取消这个任务', '由用户直接给出新的方向'],
            askedAt: at,
            resumeStatus: 'pending',
          }
        } else {
          nextStatus = 'pending'
        }
        task.feedback.push({ at, fromRole: 'pm', toRole: roleId, kind: 'retry', summary, evidence })
      } else if (outcome === 'blocked') {
        nextStatus = 'needs_human'
        gate = {
          question: summary,
          options: [],
          askedAt: at,
          resumeStatus: 'pending',
        }
      }
      let integration = null
      let integrationFailure = null
      let integrationReworkTarget = null
      let checkpoints = []
      if (outcome === 'done' && index + 1 < task.steps.length) {
        checkpoints = await this._checkpointTaskWorktrees(config, task, index)
        historyEntry.checkpoints = checkpoints
      }
      if (outcome === 'done' && nextStatus === 'ready_delivery' && this._taskWorktrees(task).some(worktree => !worktree.integratedAt)) {
        try {
          integration = await this._integrateTask(config, state, task)
        } catch (error) {
          const code = error instanceof TeamError ? error.code : 'INTEGRATION_FAILED'
          const details = error instanceof TeamError && error.details ? error.details : {}
          const failureOutput = details.output === undefined || details.output === null ? '' : String(details.output)
          const artifact = await this._writeTaskArtifact(task.id, `integration-failure-${fileStamp(at)}.log`, failureOutput)
          integrationFailure = {
            at,
            code,
            message: error instanceof Error ? error.message : String(error),
            stage: details.stage ?? 'integration',
            repo_id: details.repo_id ?? task.repo_id ?? DEFAULT_REPO_ID,
            output_path: artifact.path,
            output_bytes: artifact.bytes,
            main_before: details.main_before ?? null,
            merge_candidate: details.merge_candidate ?? null,
            branch: details.branch ?? task.worktree?.branch ?? null,
            worktree_path: details.worktree_path ?? task.worktree?.path ?? null,
            conflict_files: Array.isArray(details.conflict_files) ? [...details.conflict_files] : [],
            conflict_summary: details.conflict_summary ?? null,
            queue_entry_id: details.queue_entry_id ?? null,
          }
          task.integrationFailures = [...(task.integrationFailures ?? []), integrationFailure]
          for (const worktree of this._taskWorktrees(task)) {
            if (worktree.integratedAt) continue
            delete worktree.integratedAt
            delete worktree.integratedCommit
            delete worktree.finalCommit
          }
          const target = reworkTargetForIntegration(task.steps, index)
          historyEntry.integration_failed = true
          historyEntry.rework_target = target
          integrationReworkTarget = target
          nextIndex = target
          clearResultsFrom(task, target)
          const syncPath = details.worktree_path ?? task.worktree?.path
          const shouldSyncMain = details.main_before && syncPath && ['INTEGRATION_CONFLICT', 'INTEGRATION_REGRESSION_FAILED'].includes(code)
          if (shouldSyncMain) {
            try {
              let alreadyMerging = false
              try {
                alreadyMerging = Boolean(await this._git(['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { cwd: syncPath }))
              } catch {
                alreadyMerging = false
              }
              if (alreadyMerging) throw new Error('the task worktree already has an unresolved merge in progress; resolve it before the next integration attempt')
              await this._git(['merge', '--no-edit', details.main_before], {
                cwd: syncPath,
                label: 'sync main into task branch',
              })
            } catch (syncError) {
              try {
                const names = await this._git(['diff', '--name-only', '--diff-filter=U'], { cwd: syncPath })
                const syncFiles = names ? names.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
                integrationFailure.sync_conflict_files = syncFiles
                integrationFailure.conflict_files = [...new Set([...(integrationFailure.conflict_files ?? []), ...syncFiles])]
              } catch {
                // The sync error itself is retained below.
              }
              integrationFailure.sync_error = syncError instanceof Error ? syncError.message : String(syncError)
            }
          }
          task.feedback.push({
            at,
            fromRole: 'integrator',
            toRole: task.steps[target],
            kind: 'integration',
            summary: `自动集成失败（${code}）：${error instanceof Error ? error.message : String(error)}${integrationFailure.conflict_files?.length ? `。冲突文件：${integrationFailure.conflict_files.join(', ')}；请在任务分支工作区解决冲突并 git add，再重新 complete（Host 不会自动选边）` : ''}`,
            evidence: stableOutput([
              integrationFailure.conflict_files?.length ? `冲突文件：${integrationFailure.conflict_files.join(', ')}` : '',
              integrationFailure.conflict_summary ?? '',
              details.output ?? error instanceof Error ? error.message : String(error),
            ].filter(Boolean).join('\n'), 3000),
          })
          this._recordTaskFailure(task)
          const environmentFailure = [
            'INTEGRATION_MAIN_DIRTY',
            'INTEGRATION_UNAVAILABLE',
            'INTEGRATION_COMMAND_REQUIRED',
            'INTEGRATION_COMMIT_FAILED',
          ].includes(code)
          if (environmentFailure || task.failures >= config.settings.maxFailures) {
            nextStatus = 'needs_human'
            gate = {
              question: `任务 ${task.id} 自动集成失败（${code}）：${error instanceof Error ? error.message : String(error)}`,
              options: ['修复后继续', '暂停任务'],
              askedAt: at,
              resumeStatus: 'pending',
            }
          } else {
            nextStatus = 'pending'
            gate = null
          }
        }
      }
      task.currentIndex = nextIndex
      task.status = nextStatus
      if (['pending', 'active', 'needs_human'].includes(nextStatus)) {
        task.assignee_role = task.steps[nextIndex] ?? task.steps[task.currentIndex] ?? task.assignee_role ?? null
        task.assignee_employee_uid = task.step_assignees?.[nextIndex] ?? null
      }
      if (nextStatus === 'ready_delivery') task.assignee_employee_uid = null
      task.gate = gate
      task.active = null
      task.updatedAt = at
      if (nextStatus === 'ready_delivery') this._resetFailureBudget(task)
      await this._saveState(config, state)
      await this._appendEvent({
        event: integrationFailure
          ? 'integration_failed'
          : integration
            ? 'work_integrated_ready_delivery'
            : outcome === 'done' && nextStatus === 'ready_delivery'
              ? 'work_completed_ready_delivery'
              : 'step_completed',
        taskId: task.id,
        role: roleId,
        employeeUid: historyEntry.employee_uid,
        stepIndex: index,
        outcome,
        nextStatus,
        nextIndex,
        failures: task.failures,
        integration,
        integration_failure: integrationFailure,
        integration_rework_target: integrationReworkTarget,
      })
      await this._appendEvent({
        event: 'employee_memory_decision',
        taskId: task.id,
        role: roleId,
        employeeUid: historyEntry.employee_uid,
        stepIndex: index,
        decision: memoryDecision,
        recorded: memoryRecorded,
      })
      return {
        task_id: task.id,
        revision: task.revision,
        status: task.status,
        current_role: task.status === 'ready_delivery' ? 'pm' : task.steps[task.currentIndex],
        current_employee_uid: task.status === 'ready_delivery' ? null : task.assignee_employee_uid ?? null,
        current_step_index: task.currentIndex,
        failures: task.failures,
        max_failures: config.settings.maxFailures,
        failure_stats: { ...this._failureStats(task) },
        memory_recorded: memoryRecorded,
        memory_decision: memoryDecision,
        needs_human: task.status === 'needs_human',
        gate: task.gate,
        checkpoints,
        write_scope_mode: config.settings.writeScopeMode,
        integration,
        integration_failure: integrationFailure,
        integration_rework_target: integrationReworkTarget,
      }
  }

  async deliver(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const token = assertString(args.token, 'token')
      const report = assertString(args.report, 'report', { max: 30000 })
      const memoryNote = assertString(args.memory_note, 'memory_note', { required: false, max: MAX_MEMORY_NOTE_CHARS })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status === 'cancelled') throw new TeamError('TASK_CANCELLED', `task ${taskId} was cancelled by its version and cannot be delivered`)
      if (task.status !== 'delivering' || task.active?.kind !== 'delivery') {
        throw new TeamError('TASK_NOT_DELIVERING', `task ${taskId} is not claimed for delivery`)
      }
      if (task.active.token !== token) throw new TeamError('TOKEN_MISMATCH', 'the delivery token does not match')
      this._assertTaskRevision(task, args.expected_revision)
      const at = nowIso()
      const relativePath = path.join(TEAM_DIR, 'deliveries', `${task.id}.md`)
      const content = [
        `# ${task.id} — ${task.title}`,
        '',
        `- Delivered at: ${at}`,
        `- Goal: ${config.project.goal || '（未指定）'}`,
        `- Steps: ${task.steps.join(' -> ')}`,
        '',
        report,
        '',
      ].join('\n')
      await this._writeFileAtomic(path.join(this.root, relativePath), content)
      const pmEmployeeUid = task.active?.employeeUid ?? office.pmEmployeeUid
      if (memoryNote && !pmEmployeeUid) throw new TeamError('EMPLOYEE_REQUIRED', 'delivery memory requires a primary PM employee')
      const pmMemoryRecorded = memoryNote ? await this._appendEmployeeMemory(pmEmployeeUid, memoryNote, taskId) : false
      task.status = 'delivered'
      task.resolution = 'completed'
      task.closed_by = 'delivery'
      task.assignee_employee_uid = pmEmployeeUid ?? task.assignee_employee_uid
      task.active = null
      task.deliveredAt = at
      task.deliveryPath = relativePath.split(path.sep).join('/')
      task.updatedAt = at
      task.history.push({
        at,
        index: null,
        role: 'pm',
        employee_uid: pmEmployeeUid ?? null,
        employee_name: task.active?.employeeName ?? null,
        outcome: 'delivered',
        summary: report,
        evidence: task.deliveryPath,
        risks: '',
      })
      await this._saveState(config, state)
      const worktreeCleanups = []
      let worktreeCleanupChanged = false
      for (const worktree of this._taskWorktrees(task)) {
        if (!worktree.integratedAt) continue
        const repoId = worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID
        if (worktree.removedAt && !(await fileExists(worktree.path))) {
          worktreeCleanups.push({ removed: true, already_removed: true, path: worktree.path, repo_id: repoId })
          continue
        }
        const repoDef = this._resolveRepoId(config, repoId, { allowDisabled: true })
        const repoRoot = worktree.repoRoot ?? this._repoRoot(repoDef)
        try {
          await this._git(['worktree', 'remove', worktree.path], { cwd: repoRoot, label: 'remove delivered task worktree' })
          worktree.removedAt = at
          delete worktree.cleanupError
          worktreeCleanupChanged = true
          worktreeCleanups.push({ removed: true, path: worktree.path, repo_id: repoId })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          worktree.cleanupError = message
          worktreeCleanupChanged = true
          worktreeCleanups.push({ removed: false, path: worktree.path, repo_id: repoId, error: message })
        }
      }
      const worktreeCleanup = worktreeCleanups[0] ?? null
      if (worktreeCleanupChanged) await this._saveState(config, state)
      await this._appendEvent({ event: 'delivered', taskId: task.id, role: 'pm', employeeUid: pmEmployeeUid ?? null, deliveryPath: task.deliveryPath, worktree_cleanup: worktreeCleanup })
      const iterationContext = await this._reconcileIterationUnsafe(config, state)
      return {
        delivered: true,
        task_id: task.id,
        revision: task.revision,
        delivered_at: at,
        delivery_path: task.deliveryPath,
        pm_memory_recorded: pmMemoryRecorded,
        worktree_cleanup: worktreeCleanup,
        ...(worktreeCleanups.length > 1 ? { worktrees_cleanup: worktreeCleanups } : {}),
        version_id: task.version_id ?? null,
        version_gate: task.version_gate === true,
        repo_id: task.repo_id ?? DEFAULT_REPO_ID,
        repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
        iteration: iterationContext.summary,
        hint: task.version_id
          ? (task.version_gate
            ? 'Release-gate delivery recorded. Do not send a separate final report; follow iteration.next_action (request approval, wait for the release window, or release the version).'
            : 'Version-linked task delivery recorded. Do not send a separate final report; continue the version loop and only report when the version releases or a real decision is needed.')
          : 'Send the delivery report to the user now. Then call superteam_status to see whether another task is ready.',
      }
    })
  }

  async escalate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const question = assertString(args.question, 'question', { max: 6000 })
      const options = assertStringArray(args.options, 'options', { maxItems: 8 })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      this._assertTaskRevision(task, args.expected_revision)
      if (['active', 'delivering'].includes(task.status)) {
        throw new TeamError('ACTIVE_STEP', 'a step is currently active; record the worker blocker with superteam_complete(outcome="blocked") instead')
      }
      if (task.status === 'delivered') throw new TeamError('TASK_ALREADY_DELIVERED', `task ${taskId} was already delivered`)
      if (task.status === 'cancelled') throw new TeamError('TASK_CANCELLED', `task ${taskId} was cancelled by its version and cannot be escalated`)
      const at = nowIso()
      const resumeStatus = task.status === 'needs_human' && task.gate?.resumeStatus
        ? task.gate.resumeStatus
        : task.status === 'ready_delivery' ? 'ready_delivery' : 'pending'
      task.status = 'needs_human'
      task.gate = { question, options, askedAt: at, resumeStatus }
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({ event: 'escalated', taskId: task.id, role: 'pm', question })
      return { task_id: task.id, revision: task.revision, status: 'needs_human', gate: task.gate }
    })
  }

  async resume(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const answer = assertString(args.answer, 'answer', { max: 12000 })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      this._assertTaskRevision(task, args.expected_revision)
      if (task.status === 'cancelled') throw new TeamError('TASK_CANCELLED', `task ${taskId} was cancelled by its version and cannot be resumed`)
      if (task.status !== 'needs_human') throw new TeamError('TASK_NOT_WAITING_FOR_HUMAN', `task ${taskId} is ${task.status}, not needs_human`)
      const at = nowIso()
      const gate = task.gate ?? { question: '', resumeStatus: 'pending' }
      const plan = assertString(args.plan ?? args.new_plan, 'plan', { required: false, max: 12000 })
      const failuresBefore = {
        budget: task.failures,
        consecutive: this._failureStats(task).consecutive,
        total: this._failureStats(task).total,
      }
      task.decisions.push({ at, question: gate.question, answer, ...(plan ? { plan } : {}) })
      if (plan) {
        task.history = Array.isArray(task.history) ? task.history : []
        task.history.push({
          at,
          index: task.currentIndex,
          role: 'user',
          outcome: 'resume_plan',
          summary: plan,
          evidence: `failure budget reset after ${failuresBefore.consecutive} consecutive / ${failuresBefore.total} total failure(s)`,
          risks: '',
        })
      }
      task.status = gate.resumeStatus === 'ready_delivery' ? 'ready_delivery' : 'pending'
      if (task.status === 'pending') task.assignee_role = task.steps[task.currentIndex] ?? task.assignee_role ?? null
      task.gate = null
      this._resetFailureBudget(task)
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'resumed',
        taskId: task.id,
        role: 'pm',
        status: task.status,
        plan: plan || null,
        failures_before: failuresBefore,
      })
      return {
        task_id: task.id,
        revision: task.revision,
        status: task.status,
        current_role: task.status === 'ready_delivery' ? 'pm' : task.steps[task.currentIndex],
        failure_budget_reset: true,
        failures_before: failuresBefore,
        failure_stats: { ...this._failureStats(task) },
        ...(plan ? { plan } : {}),
        note: 'Call superteam_status and continue the team loop.',
      }
    })
  }

  async memory(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      const uid = employee.uid
      const action = args.action
      if (!['read', 'search', 'append', 'replace', 'forget'].includes(action)) {
        throw new TeamError('INVALID_ARGS', 'action must be read, search, append, replace, or forget')
      }
      if (action === 'read') {
        const content = await this._readEmployeeMemory(uid)
        const full = args.full === true
        const requestedLimit = Number.isInteger(args.max_chars) && args.max_chars > 0 ? args.max_chars : DEFAULT_MEMORY_EXCERPT_CHARS
        const limit = full ? content.length : Math.min(requestedLimit, MAX_MEMORY_READ_CHARS)
        const excerpt = full ? { text: content, truncated: false } : tailText(content, limit)
        return { employee_uid: uid, employee_name: employee.name, chars: countChars(content), max_chars: full ? null : limit, truncated: excerpt.truncated, content: excerpt.text }
      }
      if (action === 'search') {
        const query = assertString(args.query, 'query', { max: 200 })
        const requestedResults = Number.isInteger(args.max_results) && args.max_results > 0
          ? args.max_results
          : 5
        const maxResults = Math.min(requestedResults, MAX_MEMORY_SEARCH_RESULTS)
        const requestedChars = Number.isInteger(args.max_chars) && args.max_chars > 0
          ? args.max_chars
          : DEFAULT_MEMORY_EXCERPT_CHARS
        const maxChars = Math.min(requestedChars, MAX_MEMORY_READ_CHARS)
        const content = await this._readEmployeeMemory(uid)
        const result = searchMemoryLines(content, query, maxResults, maxChars)
        return {
          employee_uid: uid,
          employee_name: employee.name,
          chars: countChars(content),
          query,
          max_chars: maxChars,
          max_results: maxResults,
          ...result,
        }
      }
      if (action === 'forget') {
        const query = assertString(args.query, 'query', { max: 200 })
        const needle = query.toLowerCase()
        const before = await this._readEmployeeMemory(uid)
        const blocks = memoryBlocks(before)
        const drop = new Set()
        for (const [index, block] of blocks.entries()) {
          if (block.type === 'entry') {
            if (block.lines.join('\n').toLowerCase().includes(needle)) drop.add(index)
          } else if (/^\s*[-*]\s+/.test(block.lines[0] ?? '') && block.lines.join('\n').toLowerCase().includes(needle)) {
            drop.add(index)
          }
        }
        if (drop.size === 0) throw new TeamError('MEMORY_NOT_FOUND', `no memory entry matches ${JSON.stringify(query)}`)
        const next = blocks.filter((_, index) => !drop.has(index)).map(block => block.lines.join('\n')).join('\n')
        await this.ledger.replaceEmployeeMemory(uid, next, { historyLimit: MEMORY_HISTORY_LIMIT, organized: false })
        await this._appendEvent({
          event: 'employee_memory_forgotten',
          employeeUid: uid,
          role: null,
          reason: 'manual',
          forgotten: drop.size,
          query,
          charsBefore: countChars(before),
          charsAfter: countChars(next),
        })
        return {
          employee_uid: uid,
          employee_name: employee.name,
          action: 'forget',
          removed: drop.size,
          chars: countChars(next),
        }
      }
      const content = assertString(args.content, 'content', { max: action === 'replace' ? MAX_MEMORY_REPLACE_CHARS : MAX_MEMORY_NOTE_CHARS })
      if (action === 'append') {
        const recorded = await this._appendEmployeeMemory(uid, content)
        if (!recorded) throw new TeamError('EMPTY_MEMORY', 'nothing to append (content was empty or "none")')
        const text = await this._readEmployeeMemory(uid)
        return { employee_uid: uid, employee_name: employee.name, action: 'append', appended: true, chars: countChars(text) }
      }
      const previous = await this._readEmployeeMemory(uid)
      const next = `${this._memoryHeader(employee)}${content}\n`
      await this.ledger.replaceEmployeeMemory(uid, next, { historyLimit: MEMORY_HISTORY_LIMIT })
      await this._appendEvent({
        event: 'employee_memory_organized',
        employeeUid: uid,
        role: null,
        beforeChars: countChars(previous),
        chars: countChars(next),
      })
      return { employee_uid: uid, employee_name: employee.name, action: 'replace', replaced: true, chars: countChars(next) }
    })
  }

  _employeeChatTitle(employee, config) {
    return this._employeeDisplayName(employee, config).slice(0, 80)
  }

  _publicEmployeeChat(config, employee, chat, office = null) {
    if (!chat) return null
    const employees = [employee]
    return {
      employee_uid: employee.uid,
      employee_name: employee.name,
      roles: [...employee.roles],
      role_names: this._employeeRoleNames(employee, config),
      display_name: this._employeeDisplayName(employee, config),
      primary_pm: employee.uid === this._primaryPmUid(employees, office),
      project_name: config.project.name,
      session_id: chat.sessionId,
      title: chat.uid ? this._employeeChatTitle(employee, config) : (chat.title || this._employeeChatTitle(employee, config)),
      created_at: chat.createdAt ?? null,
      updated_at: chat.updatedAt ?? null,
    }
  }

  _publicEmployeeMail(mail) {
    return {
      id: mail.id,
      source: mail.source,
      type: mail.type,
      resource_type: mail.resourceType ?? null,
      resource_id: mail.resourceId ?? null,
      resource_version: mail.resourceVersion ?? null,
      title: mail.title ?? null,
      summary: mail.summary,
      payload: mail.payload ?? null,
      wake_policy: mail.wakePolicy,
      requires_ack: Boolean(mail.requiresAck),
      created_at: mail.createdAt ?? null,
      read_at: mail.readAt ?? null,
      acked_at: mail.ackedAt ?? null,
    }
  }

  _publicUserMailMessage(mail) {
    return {
      id: mail.id,
      from: 'user',
      content: mail.summary,
      created_at: mail.createdAt ?? null,
      read_at: mail.readAt ?? null,
      acked_at: mail.ackedAt ?? null,
    }
  }

  _employeeWorkActivity(config, state, employee) {
    const activity = this._employeeActivity(state, employee, 3)
    return {
      status: activity.status,
      working: activity.status === 'working',
      wake_enabled: Boolean(employee.wake?.enabled),
      dispatch_via_chat: employee.dispatch_via_chat === true,
      current_tasks: activity.current_tasks.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        current_role: task.current_role,
        active_worker: task.active_worker,
      })),
    }
  }

  async getEmployeeChat(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      const primaryPm = employee.uid === this._primaryPmUid(employees, office)
      const effectiveChat = chat ?? (primaryPm && office?.pmSessionId ? {
        sessionId: office.pmSessionId,
        title: office.title ?? `PM · ${config.project.name}`,
        createdAt: null,
        updatedAt: office.updatedAt ?? null,
      } : null)
      const mail = await this.ledger.readEmployeeMail(employee.uid)
      const state = await this._readStateUnsafe()
      validateState(state)
      return {
        employee: this._publicEmployee(employee, config, office),
        employee_uid: employee.uid,
        employee_name: employee.name,
        project_name: config.project.name,
        chat: this._publicEmployeeChat(config, employee, effectiveChat, office),
        pending_message_count: mail.filter((message) => !message.readAt).length,
        activity: this._employeeWorkActivity(config, state, employee),
      }
    })
  }

  async bindEmployeeChat(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      if (employee.uid === this._primaryPmUid(employees, office)) {
        throw new TeamError('EMPLOYEE_CHAT_PM', 'the primary PM employee uses the project headquarters session; choose another employee for a direct chat')
      }
      if (!employee.enabled) throw new TeamError('EMPLOYEE_DISABLED', `employee ${employee.uid} ${employee.name} is disabled`)
      const state = await this._readStateUnsafe()
      validateState(state)
      if (this._employeeActivity(state, employee, 1).status === 'working') {
        throw new TeamError('EMPLOYEE_CHAT_BUSY', `employee ${employee.uid} ${employee.name} is working right now; leave a message or use the safe interrupt flow before opening a direct chat`)
      }
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      for (const other of await this.ledger.readAllEmployeeChats()) {
        if (other.uid === employee.uid) continue
        if (other.sessionId === sessionId) {
          throw new TeamError('SESSION_ALREADY_BOUND', `this session is already bound to employee ${other.uid}`)
        }
      }
      const existing = await this.ledger.readEmployeeChat(employee.uid)
      if (existing && existing.sessionId !== sessionId && args.replace !== true) {
        throw new TeamError('EMPLOYEE_CHAT_EXISTS', `employee ${employee.uid} already has a direct chat session: ${existing.sessionId} (${existing.title})`)
      }
      const now = nowIso()
      const chat = {
        uid: employee.uid,
        sessionId,
        title: this._employeeChatTitle(employee, config),
        createdAt: existing?.sessionId === sessionId ? existing.createdAt ?? now : now,
        updatedAt: now,
      }
      await this.ledger.saveEmployeeChat(chat)
      await this.ledger.rememberEmployeeSession(employee.uid, sessionId)
      await this._appendEvent({
        event: 'employee_chat_bound',
        employeeUid: employee.uid,
        role: null,
        sessionId,
        replaced: Boolean(existing && existing.sessionId !== sessionId),
      })
      return {
        employee: this._publicEmployee(employee, config, office),
        employee_uid: employee.uid,
        employee_name: employee.name,
        project_name: config.project.name,
        chat: this._publicEmployeeChat(config, employee, chat, office),
        created: !existing,
        replaced: Boolean(existing && existing.sessionId !== sessionId),
      }
    })
  }

  async getEmployeeChatBySession(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return null
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const chat = (await this.ledger.readAllEmployeeChats()).find(item => item.sessionId === sessionId)
      if (!chat) return null
      const employee = employees.find(item => item.uid === chat.uid)
      if (!employee) return null
      return this._publicEmployeeChat(config, employee, chat, office)
    })
  }

  async employeeModel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      return { employee_uid: employee.uid, employee_name: employee.name, model: employee.model ?? null }
    })
  }

  async saveMeeting(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const meetingId = assertString(args.meetingId, 'meetingId', { max: 120 })
      if (!/^[a-z0-9][a-z0-9-]{2,119}$/.test(meetingId)) {
        throw new TeamError('INVALID_ARGS', 'meetingId must contain only lowercase letters, digits, or hyphens')
      }
      const topic = assertString(args.topic, 'topic', { max: 4000 })
      const participants = Array.isArray(args.participants) ? args.participants : []
      const interrupted = Array.isArray(args.interrupted) ? args.interrupted : []
      const interruptSkipped = Array.isArray(args.interruptSkipped) ? args.interruptSkipped : []
      const startedAt = typeof args.startedAt === 'string' ? args.startedAt : nowIso()
      const finishedAt = typeof args.finishedAt === 'string' ? args.finishedAt : nowIso()
      const relative = path.posix.join(TEAM_DIR, 'meetings', `${meetingId}.md`)
      const lines = [
        `# 超级团队会议记录 · ${topic}`,
        '',
        `- 会议 ID：${meetingId}`,
        `- 项目：${config.project.name}`,
        `- 时间：${startedAt} → ${finishedAt}`,
        '- 主持：PM',
        `- 参会员工：${participants.map(p => `${p.display_name ?? p.employee_name ?? p.role_name ?? p.role}（${p.employee_uid ?? p.role ?? '-'}）`).join('、') || '无'}`,
        `- 强制中断在岗：${interrupted.length > 0 ? '是' : '否'}`,
        ...interrupted.map(item => `  - ${item.employee_name ?? item.role}（${item.employee_uid ?? '-'}）：任务 ${item.task_id ?? '-'} 转 needs_human（取消结果：${item.cancellation?.method ?? 'unknown'}）`),
        ...(interruptSkipped.length > 0 ? [`- 未在岗、无需中断：${interruptSkipped.join('、')}`] : []),
        '',
        '## 参会员工发言',
        '',
      ]
      for (const participant of participants) {
        const display = participant.display_name ?? participant.employee_name ?? participant.role_name ?? participant.role
        lines.push(`### ${display}（${participant.employee_uid ?? participant.role ?? '-'}）`, '')
        if (participant.ok) {
          lines.push(participant.output || '（空）')
        } else {
          lines.push(`发言失败：${participant.stop_reason ?? 'error'}${participant.diagnostic ? ` — ${participant.diagnostic}` : ''}`)
          if (participant.output) lines.push('', participant.output)
        }
        lines.push('')
      }
      lines.push('## 说明', '', '以上为各员工的原始发言；会议纪要以 PM 指挥台中的整理结果为准。')
      const file = path.join(this.root, relative)
      await this._writeFileAtomic(file, `${lines.join('\n')}\n`)
      await this._appendEvent({
        event: 'meeting_recorded',
        meetingId,
        employees: participants.map(participant => participant.employee_uid ?? participant.role),
        roles: participants.map(participant => participant.role_ids ?? participant.role ?? null),
        interruptedEmployees: interrupted.map(item => item.employee_uid ?? item.role),
      })
      return { meeting_id: meetingId, path: relative, file }
    })
  }

  async appendEmployeeChatMemory(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_CHAT', `this session is not the direct chat for employee ${employee.uid}`)
      }
      const content = assertString(args.content, 'content', { max: MAX_MEMORY_NOTE_CHARS })
      const recorded = await this._appendEmployeeMemory(employee.uid, content)
      if (!recorded) throw new TeamError('EMPTY_MEMORY', 'nothing to append (content was empty or "none")')
      const text = await this._readEmployeeMemory(employee.uid)
      await this._appendEvent({
        event: 'employee_chat_memory_appended',
        employeeUid: employee.uid,
        role: null,
        sessionId,
        chars: countChars(text),
      })
      return { employee_uid: employee.uid, employee_name: employee.name, action: 'remember', appended: true, chars: countChars(text) }
    })
  }

  async employeeMemoryMeta(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      const row = await this.ledger.readEmployeeMemory(employee.uid)
      const updatedAt = row?.updatedAt ?? null
      return {
        employee_uid: employee.uid,
        employee_name: employee.name,
        chars: countChars(row?.content ?? ''),
        updated_at: updatedAt,
        mtime_ms: updatedAt && Number.isFinite(Date.parse(updatedAt)) ? Date.parse(updatedAt) : null,
      }
    })
  }

  async replaceEmployeeChatMemory(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      if (employee.uid === this._primaryPmUid(employees, office)) {
        throw new TeamError('EMPLOYEE_CHAT_PM', 'the primary PM employee uses superteam_memory instead of a direct-chat memory reset')
      }
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_CHAT', `this session is not the direct chat for employee ${employee.uid}`)
      }
      const content = assertString(args.content, 'content', { max: MAX_MEMORY_REPLACE_CHARS })
      if (NO_VALUE_RE.test(content)) {
        throw new TeamError('EMPTY_MEMORY', 'nothing to store (content was empty or "none")')
      }
      const before = await this._readEmployeeMemory(employee.uid)
      const next = `${this._memoryHeader(employee)}${content}\n`
      await this.ledger.replaceEmployeeMemory(employee.uid, next, { historyLimit: MEMORY_HISTORY_LIMIT })
      await this._appendEvent({
        event: 'employee_chat_memory_organized',
        employeeUid: employee.uid,
        role: null,
        sessionId,
        beforeChars: countChars(before),
        chars: countChars(next),
      })
      return {
        employee_uid: employee.uid,
        employee_name: employee.name,
        action: 'replace_memory',
        replaced: true,
        before_chars: countChars(before),
        chars: countChars(next),
      }
    })
  }

  async employeeMemoryOrganizedSince(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const since = assertString(args.since, 'since', { max: 64 })
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      const row = await this.ledger.readEmployeeMemory(employee.uid)
      return Boolean(row?.organizedAt && String(row.organizedAt) >= since)
    })
  }

  async employeeSessionIndex() {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return {}
      const index = await this.ledger.readEmployeeSessions()
      for (const chat of await this.ledger.readAllEmployeeChats()) {
        const list = index[chat.uid] ?? (index[chat.uid] = [])
        if (!list.includes(chat.sessionId)) list.push(chat.sessionId)
      }
      return index
    })
  }

  async addEmployeeChatMessage(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      if (!employee.enabled) throw new TeamError('EMPLOYEE_DISABLED', `employee ${employee.uid} ${employee.name} is disabled`)
      if (employee.uid === this._primaryPmUid(employees, office)) {
        throw new TeamError('EMPLOYEE_CHAT_PM', 'the primary PM employee uses the project headquarters session; messages for the PM belong in that session')
      }
      const content = assertString(args.content, 'content', { max: MAX_ROLE_CHAT_MESSAGE_CHARS })
      const mail = {
        id: randomUUID(),
        source: 'user',
        type: 'user_message',
        title: `用户留言：${employee.name}`,
        summary: content,
        payload: null,
        wakePolicy: 'immediate',
        requiresAck: true,
        dedupeKey: null,
        createdAt: nowIso(),
        readAt: null,
        ackedAt: null,
      }
      const stored = await this.ledger.addEmployeeMail(employee.uid, mail)
      await this._appendEvent({
        event: 'employee_chat_message_left',
        employeeUid: employee.uid,
        role: null,
        messageId: stored.id,
        chars: countChars(content),
      })
      const mails = await this.ledger.readEmployeeMail(employee.uid)
      return {
        employee_uid: employee.uid,
        employee_name: employee.name,
        mail: this._publicEmployeeMail(stored),
        message: this._publicUserMailMessage(stored),
        pending_message_count: mails.filter((item) => !item.readAt).length,
      }
    })
  }

  async consumeEmployeeChatMessages(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const employee = this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this.ledger.readEmployeeChat(employee.uid)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_EMPLOYEE_CHAT', `this session is not the direct chat for employee ${employee.uid}`)
      }
      const now = nowIso()
      const mails = await this.ledger.readEmployeeMail(employee.uid)
      const unread = mails.filter(mail => mail.source === 'user' && !mail.readAt)
      const marked = []
      for (const mail of unread) {
        const updated = await this.ledger.markEmployeeMailAcked(employee.uid, mail.id, now)
        marked.push(updated ?? { ...mail, readAt: now, ackedAt: now })
      }
      if (unread.length > 0) {
        await this._appendEvent({
          event: 'employee_chat_messages_read',
          employeeUid: employee.uid,
          role: null,
          sessionId,
          count: marked.length,
        })
      }
      return {
        employee_uid: employee.uid,
        employee_name: employee.name,
        items: marked.map(message => this._publicUserMailMessage(message)),
        count: marked.length,
      }
    })
  }

  async adoptSession(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      if (args.confirm !== true) {
        throw new TeamError('CONFIRMATION_REQUIRED', 'moving the project PM session requires explicit user confirmation and confirm=true')
      }
      const active = state.tasks.find(task => ['active', 'delivering'].includes(task.status))
      if (active) {
        throw new TeamError('ACTIVE_TASK', `task ${active.id} is ${active.status}; finish or block it before moving the project PM session`)
      }
      let office = await this._readOfficeUnsafe()
      if (office === null) office = this._makeOffice(config, sessionId)
      const previous = office.pmSessionId
      if (previous === sessionId) {
        return {
          adopted: false,
          already_primary: true,
          pm_session_id: sessionId,
          title: office.title,
          note: 'This session is already the primary PM session for the project.',
        }
      }
      const at = nowIso()
      office.pmSessionId = sessionId
      office.updatedAt = at
      office.lastSeenAt = at
      await this._writeJson(this.officeFile, office)
      await this._appendEvent({
        event: 'pm_session_adopted',
        role: 'pm',
        previousSessionId: previous,
        newSessionId: sessionId,
      })
      return {
        adopted: true,
        previous_pm_session_id: previous,
        pm_session_id: sessionId,
        title: office.title,
        note: 'The project headquarters now points to this session. If a tick schedule existed, call superteam_tick(action="ensure", every_minutes=...) from this session so the existing schedule is retargeted here instead of creating a duplicate.',
      }
    })
  }

  async recordTick(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const { office } = await this._ensureOfficeUnsafe(config, sessionId)
      this._assertPrimarySession(office, sessionId)
      const at = nowIso()
      if (args.scheduleId === null || args.scheduleId === undefined || args.scheduleId === '') {
        office.tick = null
      } else {
        const scheduleId = assertString(args.scheduleId, 'scheduleId', { max: 200 })
        const everySeconds = Number.isInteger(args.everySeconds) && args.everySeconds >= 60
          ? args.everySeconds
          : (office.tick?.everySeconds ?? 3600)
        const title = assertString(args.title, 'title', { required: false, max: 120 })
        office.tick = {
          scheduleId,
          everySeconds,
          title,
          targetSessionId: sessionId,
          updatedAt: at,
        }
      }
      office.updatedAt = at
      await this._writeJson(this.officeFile, office)
      return office.tick
    })
  }

  async configureRole(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const action = args.action
      if (!['list', 'set', 'delete'].includes(action)) {
        throw new TeamError('INVALID_ARGS', 'action must be list, set, or delete')
      }
      const versions = await this._listVersionsUnsafe()
      const employees = await this.ledger.readAllEmployees()
      if (action === 'list') {
        return {
          action: 'list',
          default_steps: [...config.settings.defaultSteps],
          roles: Object.entries(config.roles).map(([roleId, role]) => ({
            role: roleId,
            name: role.name,
            assignable: role.assignable,
            employees: employees.filter(employee => employee.roles.includes(roleId)).map(employee => ({
              employee_uid: employee.uid,
              employee_name: employee.name,
              enabled: employee.enabled,
            })),
          })),
        }
      }
      for (const prohibited of ['charter', 'model', 'codename', 'wake', 'wake_enabled', 'wake_every_minutes']) {
        if (args[prohibited] !== undefined) {
          throw new TeamError('INVALID_ARGS', `${prohibited} belongs to an employee, not a role; use superteam_employees to change the employee`)
        }
      }
      const roleId = assertString(args.role, 'role', { max: 32 })
      if (!ROLE_ID_RE.test(roleId)) {
        throw new TeamError('INVALID_ARGS', `invalid role id ${JSON.stringify(roleId)}; use lowercase letters, digits, "_" or "-"`)
      }
      const existing = config.roles[roleId]
      if (action === 'delete') {
        this._role(config, roleId)
        if (roleId === 'pm') throw new TeamError('ROLE_PROTECTED', 'the pm role cannot be deleted')
        const remainingAssignable = Object.entries(config.roles)
          .filter(([id, role]) => id !== roleId && role.assignable)
          .map(([id]) => id)
        if (remainingAssignable.length === 0) {
          throw new TeamError('LAST_ASSIGNABLE_ROLE', `cannot delete ${roleId}; at least one assignable role must remain`)
        }
        const holders = employees.filter(employee => employee.roles.includes(roleId))
        const gateVersions = this._activeVersionGateRoleUse(roleId, versions)
        const referencingTasks = state.tasks.filter(task => !['delivered', 'cancelled'].includes(task.status) && task.steps.includes(roleId))
        const blockers = []
        const explicitRepoAccess = []
        for (const repo of config.repos ?? []) {
          const access = repo.access ?? { read: [], write: [] }
          const references = (access.read ?? []).includes(roleId) || (access.write ?? []).includes(roleId)
          if (!references) continue
          if (repo.accessExplicit === true) {
            explicitRepoAccess.push(repo.id)
          } else {
            repo.access = {
              read: (access.read ?? []).filter(id => id !== roleId),
              write: (access.write ?? []).filter(id => id !== roleId),
            }
          }
        }
        if (holders.length > 0) blockers.push(`employees still holding it: ${holders.map(employee => `${employee.uid} ${employee.name}`).join(', ')}`)
        if (gateVersions.length > 0) blockers.push(`active version gate/review policy references: ${gateVersions.join(', ')}`)
        if (referencingTasks.length > 0) blockers.push(`undelivered tasks referencing it in their steps: ${referencingTasks.map(task => task.id).join(', ')}`)
        if (explicitRepoAccess.length > 0) blockers.push(`repository access still grants it: ${explicitRepoAccess.join(', ')}`)
        if (blockers.length > 0) {
          throw new TeamError('ROLE_IN_USE', `cannot delete ${roleId}; ${blockers.join('; ')}`)
        }
        delete config.roles[roleId]
        config.settings.resourcePools = reconcileResourcePoolsForRoles(
          config.settings.resourcePools,
          config.roles,
          config.settings.maxParallelWorkers,
        )
        const defaultSteps = config.settings.defaultSteps.filter(id => config.roles[id]?.assignable)
        config.settings.defaultSteps = defaultSteps.length > 0 ? defaultSteps : remainingAssignable.slice(0, MAX_STEPS)
        config.ticket_types = repairTicketTypesForRoles(config.ticket_types, config.roles, config.settings.defaultSteps)
        await this._writeJson(this.configFile, config)
        await this._writeBoard(config, state)
        await this._appendEvent({ event: 'role_deleted', role: 'pm', employeeUid: office.pmEmployeeUid ?? null, deletedRole: roleId })
        return { action: 'delete', role: roleId, default_steps: [...config.settings.defaultSteps] }
      }
      const name = args.name !== undefined
        ? assertString(args.name, 'name', { max: 100 })
        : (existing?.name ?? roleId)
      const assignable = args.assignable !== undefined
        ? Boolean(args.assignable)
        : (existing?.assignable ?? roleId !== 'pm')
      if (roleId === 'pm' && assignable) {
        throw new TeamError('INVALID_ARGS', 'the pm role is the dispatcher and must not be assignable')
      }
      const remainingAssignable = Object.entries(config.roles)
        .filter(([id, role]) => id !== roleId && role.assignable)
        .map(([id]) => id)
      if (!assignable && remainingAssignable.length === 0) {
        throw new TeamError('LAST_ASSIGNABLE_ROLE', `cannot disable ${roleId}; at least one assignable role must remain`)
      }
      if (existing?.assignable && !assignable) {
        const gateVersions = this._activeVersionGateRoleUse(roleId, versions)
        if (gateVersions.length > 0) {
          throw new TeamError('ROLE_IN_USE', `cannot disable ${roleId}; active version gate/review policy references this role: ${gateVersions.join(', ')}`)
        }
        const referencingTasks = state.tasks.filter(task => !['delivered', 'cancelled'].includes(task.status) && task.steps.includes(roleId))
        if (referencingTasks.length > 0) {
          throw new TeamError('ROLE_IN_USE', `cannot disable ${roleId}; undelivered tasks reference this role in their steps: ${referencingTasks.map(task => task.id).join(', ')}`)
        }
      }
      const isNew = !existing
      config.roles[roleId] = { name, assignable }
      config.settings.resourcePools = reconcileResourcePoolsForRoles(
        config.settings.resourcePools,
        config.roles,
        config.settings.maxParallelWorkers,
      )
      const defaultSteps = config.settings.defaultSteps.filter(id => config.roles[id]?.assignable)
      config.settings.defaultSteps = defaultSteps.length > 0 ? defaultSteps : remainingAssignable.slice(0, MAX_STEPS)
      config.ticket_types = repairTicketTypesForRoles(config.ticket_types, config.roles, config.settings.defaultSteps)
      await this._writeJson(this.configFile, config)
      if (isNew) await this._ensureEmployeesUnsafe(config, { roleIds: [roleId], notifyJoined: true, office })
      await this._writeBoard(config, state)
      await this._appendEvent({
        event: 'role_configured',
        role: 'pm',
        employeeUid: office.pmEmployeeUid ?? null,
        configuredRole: roleId,
        name,
        assignable,
      })
      return {
        action: 'set',
        role: roleId,
        role_config: { name, assignable },
        default_steps: [...config.settings.defaultSteps],
        note: 'Roles are capability labels only. Employee identity, charter, model, wake, memory, chat and inbox live on employees.',
      }
    })
  }

  async configureEmployee(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const action = args.action ?? 'set'
      if (!['list', 'set', 'set_primary_pm'].includes(action)) {
        throw new TeamError('INVALID_ARGS', 'action must be list, set, or set_primary_pm')
      }
      let employees = await this.ledger.readAllEmployees()
      const primaryPmUid = this._primaryPmUid(employees, office)
      if (action === 'list') {
        return {
          action: 'list',
          primary_pm_uid: primaryPmUid,
          employees: employees.map(employee => this._publicEmployee(employee, config, office)),
          roles: Object.entries(config.roles).map(([roleId, role]) => ({ role: roleId, name: role.name, assignable: role.assignable })),
        }
      }
      if (action === 'set_primary_pm') {
        const uid = assertString(args.employee_uid, 'employee_uid', { max: 32 })
        const employee = this._employee(config, employees, uid)
        if (!employee.enabled) throw new TeamError('EMPLOYEE_DISABLED', `employee ${uid} is disabled`)
        if (!employee.roles.includes('pm')) {
          throw new TeamError('EMPLOYEE_ROLE_MISMATCH', `employee ${uid} (${employee.name}) does not hold the pm role`)
        }
        office.pmEmployeeUid = uid
        office.updatedAt = nowIso()
        await this._writeJson(this.officeFile, office)
        await this._appendEvent({ event: 'primary_pm_employee_changed', role: 'pm', employeeUid: uid })
        return { action: 'set_primary_pm', primary_pm_uid: uid, employee: this._publicEmployee(employee, config, office) }
      }
      const existing = args.employee_uid !== undefined && args.employee_uid !== null && args.employee_uid !== ''
        ? this._employee(config, employees, assertString(args.employee_uid, 'employee_uid', { max: 32 }))
        : null
      const uid = existing?.uid ?? null
      const name = args.name !== undefined || !existing
        ? normalizeEmployeeName(args.name, 'employee')
        : existing.name
      const usedNames = employeeNamesInUse(employees, uid)
      if (usedNames.has(employeeNameKey(name))) {
        throw new TeamError('EMPLOYEE_NAME_IN_USE', `employee name ${JSON.stringify(name)} is already used in this project`)
      }
      if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
        throw new TeamError('INVALID_ARGS', 'enabled must be a boolean')
      }
      let enabled = args.enabled !== undefined ? args.enabled : (existing?.enabled ?? true)
      let roles
      if (args.roles !== undefined) {
        if (!Array.isArray(args.roles) || args.roles.length === 0) {
          throw new TeamError('INVALID_ARGS', 'roles must be a non-empty array of role ids')
        }
        roles = [...new Set(args.roles.map(roleId => {
          const value = assertString(roleId, 'roles[]', { max: 32 })
          this._role(config, value)
          return value
        }))]
      } else if (existing) {
        roles = [...existing.roles]
      } else {
        throw new TeamError('INVALID_ARGS', 'roles is required when creating an employee')
      }
      if (enabled && roles.length === 0) {
        throw new TeamError('INVALID_ARGS', 'an enabled employee must hold at least one role')
      }
      let charter = args.charter !== undefined
        ? assertString(args.charter, 'charter', { max: 8000 })
        : existing?.charter
      if (!charter) {
        charter = roles.length === 1
          ? (DEFAULT_ROLE_DEFS[roles[0]]?.charter ?? `承担「${config.roles[roles[0]].name}」岗位职责，对交付结果负责。`)
          : `承担 ${roles.map(roleId => config.roles[roleId].name).join('、')} 岗位职责，对交付结果负责。`
      }
      let model = existing?.model ?? null
      if (args.clear_model === true) model = null
      else if (args.model !== undefined) model = normalizeRoleModel(args.model, 'employee model')
      let wake = existing?.wake ? { ...existing.wake } : { enabled: false, every_minutes: DEFAULT_ROLE_WAKE_MINUTES }
      if (args.wake !== undefined) wake = normalizeEmployeeWake(args.wake, 'employee')
      else if (args.wake_enabled !== undefined || args.wake_every_minutes !== undefined) {
        wake = normalizeEmployeeWake({
          ...wake,
          ...(args.wake_enabled === undefined ? {} : { enabled: args.wake_enabled }),
          ...(args.wake_every_minutes === undefined ? {} : { every_minutes: args.wake_every_minutes }),
        }, 'employee')
      }
      if (existing && existing.enabled && !enabled) {
        if (uid === primaryPmUid) {
          throw new TeamError('PRIMARY_PM_EMPLOYEE', 'choose another primary PM employee with action="set_primary_pm" before disabling the current primary PM')
        }
        const active = state.tasks.find(task => ['active', 'delivering'].includes(task.status) && task.active?.employeeUid === uid)
        if (active) {
          throw new TeamError('EMPLOYEE_IN_USE', `cannot disable employee ${uid}; task ${active.id} is currently using that employee`)
        }
      }
      if (existing) {
        const activeWork = state.tasks.find(task => task.status === 'active'
          && task.active?.kind === 'work'
          && task.active?.employeeUid === uid)
        if (activeWork && !roles.includes(activeWork.active.role)) {
          throw new TeamError('EMPLOYEE_IN_USE', `cannot remove role ${activeWork.active.role} from employee ${uid} while task ${activeWork.id} is using that role`)
        }
      }
      if (existing && uid === primaryPmUid && (!enabled || !roles.includes('pm'))) {
        throw new TeamError('PRIMARY_PM_EMPLOYEE', 'the current primary PM must stay enabled with the pm role; choose another primary PM first')
      }
      if (roles.includes('pm') && wake.enabled) {
        throw new TeamError('EMPLOYEE_WAKE_PM', 'an employee holding the pm role uses the project tick/watch instead of per-employee autonomous wake')
      }
      let dispatchViaChat = existing?.dispatch_via_chat === true
      if (args.dispatch_via_chat !== undefined) {
        if (args.dispatch_via_chat !== null && typeof args.dispatch_via_chat !== 'boolean') {
          throw new TeamError('INVALID_ARGS', 'dispatch_via_chat must be a boolean')
        }
        dispatchViaChat = args.dispatch_via_chat === true
      }
      if (roles.includes('pm') && dispatchViaChat) {
        throw new TeamError('EMPLOYEE_WAKE_PM', 'an employee holding the pm role uses the project headquarters session instead of per-employee direct-chat dispatch')
      }
      if (!enabled) {
        wake = { ...wake, enabled: false }
        dispatchViaChat = false
      }
      if (wake.enabled || dispatchViaChat) {
        const chat = existing ? await this.ledger.readEmployeeChat(uid) : null
        if (!chat) {
          throw new TeamError('EMPLOYEE_CHAT_REQUIRED', `open the direct chat for employee ${uid ?? '(new employee)'} once before enabling autonomous wake or direct-chat dispatch`)
        }
      }
      if (existing) {
        const updated = await this.ledger.saveEmployee({
          uid,
          name,
          roles,
          charter,
          model,
          wake,
          dispatch_via_chat: dispatchViaChat,
          enabled,
          createdAt: existing.createdAt,
          updatedAt: nowIso(),
        })
        employees = employees.map(employee => employee.uid === uid ? updated : employee)
        const chat = await this.ledger.readEmployeeChat(uid)
        if (chat) {
          const title = this._employeeChatTitle(updated, config)
          if (chat.title !== title) {
            await this.ledger.saveEmployeeChat({ ...chat, title, updatedAt: nowIso() })
          }
        }
        await this._writeBoard(config, state)
        await this._appendEvent({
          event: 'employee_updated',
          role: null,
          employeeUid: uid,
          actorEmployeeUid: office.pmEmployeeUid ?? null,
          fields: Object.keys(args).filter(key => ['name', 'roles', 'charter', 'model', 'clear_model', 'wake', 'wake_enabled', 'wake_every_minutes', 'dispatch_via_chat', 'enabled'].includes(key)),
        })
        return {
          action: 'set',
          employee: this._publicEmployee(updated, config, office),
          primary_pm_uid: primaryPmUid,
          note: 'The employee change applies to later claims, future workers, and the employee direct chat (a live chat gets a model selection for its next step; clearing the model restores the current default). Already active task workers keep their current model and prompt. Memory and chat data are not removed.',
        }
      }
      const created = await this.ledger.createEmployee({
        name,
        roles,
        charter,
        model,
        wake,
        dispatch_via_chat: dispatchViaChat,
        enabled,
      }, {
        memoryContent: (newUid) => this._memoryHeader({ uid: newUid, name, roles }),
      })
      if (!primaryPmUid && created.roles.includes('pm')) {
        office.pmEmployeeUid = created.uid
        office.updatedAt = nowIso()
        await this._writeJson(this.officeFile, office)
      }
      await this._writeBoard(config, state)
      await this._appendEvent({
        event: 'employee_created',
        role: null,
        employeeUid: created.uid,
        actorEmployeeUid: office.pmEmployeeUid ?? null,
      })
      await this._notifyEmployeeJoinedUnsafe(created, config, office, [...employees, created])
      return {
        action: 'set',
        employee: this._publicEmployee(created, config, office),
        primary_pm_uid: primaryPmUid,
        note: 'Employee created with a permanent UID. Add it to a role before assigning work.',
      }
    })
  }

  async configureSettings(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const next = { ...config.settings }
      if (args.max_parallel_workers !== undefined) {
        if (!Number.isInteger(args.max_parallel_workers)
          || args.max_parallel_workers < 1
          || args.max_parallel_workers > MAX_PARALLEL_WORKERS) {
          throw new TeamError('INVALID_ARGS', `max_parallel_workers must be an integer between 1 and ${MAX_PARALLEL_WORKERS}`)
        }
        next.maxParallelWorkers = args.max_parallel_workers
        const clamped = {}
        for (const [roleId, limit] of Object.entries(next.roleConcurrency ?? {})) {
          clamped[roleId] = Math.min(limit, next.maxParallelWorkers)
        }
        next.roleConcurrency = clamped
      }
      if (args.integration_command !== undefined) {
        if (typeof args.integration_command !== 'string') {
          throw new TeamError('INVALID_ARGS', 'integration_command must be a string')
        }
        const command = args.integration_command.trim()
        if (command.length > MAX_INTEGRATION_COMMAND_CHARS) {
          throw new TeamError('INVALID_ARGS', `integration_command is longer than ${MAX_INTEGRATION_COMMAND_CHARS} characters`)
        }
        next.integrationCommand = command
      }
      if (args.integration_timeout_ms !== undefined) {
        if (!Number.isInteger(args.integration_timeout_ms)
          || args.integration_timeout_ms < MIN_INTEGRATION_TIMEOUT_MS
          || args.integration_timeout_ms > MAX_INTEGRATION_TIMEOUT_MS) {
          throw new TeamError('INVALID_ARGS', `integration_timeout_ms must be an integer between ${MIN_INTEGRATION_TIMEOUT_MS} and ${MAX_INTEGRATION_TIMEOUT_MS}`)
        }
        next.integrationTimeoutMs = args.integration_timeout_ms
      }
      if (args.lock_lease_minutes !== undefined) {
        if (!Number.isInteger(args.lock_lease_minutes)
          || args.lock_lease_minutes < 1
          || args.lock_lease_minutes > 1440) {
          throw new TeamError('INVALID_ARGS', 'lock_lease_minutes must be an integer between 1 and 1440')
        }
        next.lockLeaseMinutes = args.lock_lease_minutes
      }
      if (args.memory_max_entries !== undefined) {
        if (!Number.isInteger(args.memory_max_entries) || args.memory_max_entries < 5 || args.memory_max_entries > 200) {
          throw new TeamError('INVALID_ARGS', 'memory_max_entries must be an integer between 5 and 200')
        }
        next.memoryMaxEntries = args.memory_max_entries
      }
      if (args.memory_retention_days !== undefined) {
        if (!Number.isInteger(args.memory_retention_days) || args.memory_retention_days < 0 || args.memory_retention_days > 3650) {
          throw new TeamError('INVALID_ARGS', 'memory_retention_days must be an integer between 0 and 3650 (0 keeps entries without age expiry)')
        }
        next.memoryRetentionDays = args.memory_retention_days
      }
      if (args.role_concurrency !== undefined) {
        if (typeof args.role_concurrency !== 'object' || args.role_concurrency === null || Array.isArray(args.role_concurrency)) {
          throw new TeamError('INVALID_ARGS', 'role_concurrency must be an object like { "developer": 2 }')
        }
        const roleConcurrency = {}
        for (const [roleId, rawLimit] of Object.entries(args.role_concurrency)) {
          const role = this._role(config, roleId)
          if (!role.assignable) throw new TeamError('ROLE_NOT_ASSIGNABLE', `role ${roleId} cannot have a concurrency quota`)
          if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > next.maxParallelWorkers) {
            throw new TeamError('INVALID_ARGS', `role_concurrency.${roleId} must be an integer between 1 and max_parallel_workers (${next.maxParallelWorkers})`)
          }
          roleConcurrency[roleId] = rawLimit
        }
        next.roleConcurrency = roleConcurrency
      }
      if (args.write_scope_mode !== undefined) {
        if (!WRITE_SCOPE_MODES.includes(args.write_scope_mode)) {
          throw new TeamError('INVALID_ARGS', `write_scope_mode must be one of ${WRITE_SCOPE_MODES.join(', ')}`)
        }
        next.writeScopeMode = args.write_scope_mode
      }
      if (args.resource_pools !== undefined) {
        next.resourcePools = normalizeResourcePools(args.resource_pools, config.roles, next.maxParallelWorkers)
      } else if (args.max_parallel_workers !== undefined) {
        const pools = {}
        for (const [name, pool] of Object.entries(next.resourcePools ?? {})) {
          pools[name] = { ...pool, capacity: Math.min(pool.capacity, next.maxParallelWorkers) }
        }
        next.resourcePools = pools
      }
      if (args.max_items_per_version !== undefined) {
        if (args.max_items_per_version === null) {
          next.maxItemsPerVersion = null
        } else if (!Number.isInteger(args.max_items_per_version)
          || args.max_items_per_version < 1
          || args.max_items_per_version > MAX_ITEMS_PER_VERSION_LIMIT) {
          throw new TeamError('INVALID_ARGS', `max_items_per_version must be null or an integer between 1 and ${MAX_ITEMS_PER_VERSION_LIMIT}`)
        } else {
          next.maxItemsPerVersion = args.max_items_per_version
        }
      }
      const hasRepoIntegration = (Array.isArray(config.repos) ? config.repos : []).some(repo => repo.enabled !== false
        && (repo.id === DEFAULT_REPO_ID
          ? (args.integration_command !== undefined ? next.integrationCommand : repo.integrationCommand ?? next.integrationCommand)
          : repo.integrationCommand)?.trim())
      if (next.maxParallelWorkers > 1 && !next.integrationCommand.trim() && !hasRepoIntegration) {
        throw new TeamError('INTEGRATION_COMMAND_REQUIRED', 'max_parallel_workers > 1 requires an integration_command so every parallel task is merged and regression-tested serially')
      }
      config.settings = next
      if (Array.isArray(config.repos)) {
        config.repos = config.repos.map(repo => repo.id !== DEFAULT_REPO_ID ? repo : {
          ...repo,
          ...(args.integration_command !== undefined ? { integrationCommand: next.integrationCommand } : {}),
          ...(args.integration_timeout_ms !== undefined ? { integrationTimeoutMs: next.integrationTimeoutMs } : {}),
        })
      }
      await this._writeJson(this.configFile, config)
      await this._writeBoard(config, state)
      await this._appendEvent({
        event: 'team_settings_configured',
        role: 'pm',
        maxParallelWorkers: next.maxParallelWorkers,
        integrationCommand: next.integrationCommand,
      })
      const parallel = await this._parallelReadiness(config, state)
      return {
        settings: {
          maxParallelWorkers: next.maxParallelWorkers,
          integrationCommand: next.integrationCommand,
          integrationTimeoutMs: next.integrationTimeoutMs,
          memoryMaxEntries: next.memoryMaxEntries,
          memoryRetentionDays: next.memoryRetentionDays,
          roleConcurrency: { ...next.roleConcurrency },
          lockLeaseMinutes: next.lockLeaseMinutes,
          writeScopeMode: next.writeScopeMode,
          resourcePools: structuredClone(next.resourcePools ?? {}),
          maxItemsPerVersion: next.maxItemsPerVersion ?? null,
        },
        parallel: {
          requested: parallel.requested,
          effective_max: parallel.effective,
          available: parallel.available,
          ...(parallel.reason ? { reason: parallel.reason } : {}),
        },
        note: 'maxParallelWorkers only controls concurrency. Every new work claim requires and uses a task worktree; legacy shared-workspace tasks from an older version must finish before parallel capacity is available.',
      }
    })
  }

  async worktreeList(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      if (args.include_removed !== undefined && typeof args.include_removed !== 'boolean') {
        throw new TeamError('INVALID_ARGS', 'include_removed must be a boolean')
      }
      const taskId = args.task_id === undefined || args.task_id === null || args.task_id === ''
        ? null
        : assertString(args.task_id, 'task_id', { max: 40 })
      const worktrees = []
      for (const task of state.tasks) {
        if (taskId && task.id !== taskId) continue
        const repoFilter = args.repo_id === undefined || args.repo_id === null || args.repo_id === ''
          ? null
          : this._resolveRepoId(config, args.repo_id, { allowDisabled: true }).id
        for (const worktree of this._taskWorktrees(task)) {
          if (repoFilter && (worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID) !== repoFilter) continue
          if (args.include_removed !== true && worktree.removedAt && !(await fileExists(worktree.path))) continue
          worktrees.push(await this._describeTaskWorktree(task, worktree))
        }
      }
      return {
        total: worktrees.length,
        worktrees,
        note: 'Branches and commits are retained after cleanup. A later claim restores a cleaned task worktree from its existing branch.',
      }
    })
  }

  async worktreeCleanup(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id', { max: 40 })
      if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
        throw new TeamError('INVALID_ARGS', 'expected_revision is required for worktree cleanup')
      }
      for (const [key, value] of [['archive_changes', args.archive_changes], ['discard_changes', args.discard_changes]]) {
        if (value !== undefined && typeof value !== 'boolean') {
          throw new TeamError('INVALID_ARGS', `${key} must be a boolean`)
        }
      }
      const archiveChanges = args.archive_changes === true
      const discardChanges = args.discard_changes === true
      if (archiveChanges && discardChanges) {
        throw new TeamError('INVALID_ARGS', 'archive_changes and discard_changes cannot both be true')
      }
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      this._assertTaskRevision(task, args.expected_revision)
      const worktrees = this._taskWorktrees(task)
      if (worktrees.length === 0) throw new TeamError('WORKTREE_NOT_FOUND', `task ${taskId} has no recorded worktree`)
      if (['active', 'delivering'].includes(task.status)) {
        throw new TeamError('WORKTREE_IN_USE', `task ${taskId} is ${task.status}; finish or stop its active work before cleaning its worktree`)
      }
      const at = nowIso()
      const results = []
      for (const worktree of worktrees) {
        const repoId = worktree.repoId ?? task.repo_id ?? DEFAULT_REPO_ID
        const repoDef = this._resolveRepoId(config, repoId, { allowDisabled: true })
        const repoRoot = worktree.repoRoot ?? this._repoRoot(repoDef)
        const base = {
          task_id: task.id,
          repo_id: repoId,
          worktree_path: worktree.path,
          worktree_branch: worktree.branch,
          integrated: Boolean(worktree.integratedAt),
        }
        if (!(await fileExists(worktree.path))) {
          try {
            await this._git(['worktree', 'prune'], { cwd: repoRoot, label: 'git worktree prune' })
          } catch {
            // Recording the missing directory is still useful; git can prune a stale registration later.
          }
          if (worktree.removedAt) {
            results.push({
              removed: true,
              already_removed: true,
              ...base,
              directory_existed: false,
              archived_changes: false,
              archived_commit: null,
              discarded_changes: false,
            })
            continue
          }
          worktree.removedAt = at
          delete worktree.cleanupError
          task.updatedAt = at
          await this._saveState(config, state)
          await this._appendEvent({ event: 'worktree_cleaned', taskId: task.id, role: 'pm', repoId, branch: worktree.branch, path: worktree.path, directory_existed: false, archived_commit: null })
          results.push({
            removed: true,
            already_removed: false,
            ...base,
            directory_existed: false,
            archived_changes: false,
            archived_commit: null,
            discarded_changes: false,
          })
          continue
        }
        const described = await this._describeTaskWorktree(task, worktree)
        if (described.inspect_error) {
          throw new TeamError('WORKTREE_INSPECT_FAILED', `cannot safely inspect worktree ${worktree.path} for ${task.id}: ${described.inspect_error}`)
        }
        if (described.dirty && !archiveChanges && !discardChanges) {
          throw new TeamError('WORKTREE_DIRTY', `worktree ${worktree.path} for ${task.id} has uncommitted or untracked changes (${described.changes?.length ?? 'some'} shown); commit/clean them, or pass archive_changes=true to commit a cleanup snapshot to the task branch, or discard_changes=true to delete them`)
        }
        let archivedCommit = null
        if (described.dirty && archiveChanges) {
          const committed = await this._commitTaskWorktree(task, `superteam: ${task.id} cleanup snapshot`, worktree)
          if (!committed) throw new TeamError('WORKTREE_DIRTY', `worktree ${worktree.path} for ${task.id} reported changes but nothing could be committed`)
          archivedCommit = await this._git(['rev-parse', 'HEAD'], { cwd: worktree.path })
        }
        try {
          await this._git(['worktree', 'remove', '--force', worktree.path], { cwd: repoRoot, label: 'remove task worktree' })
        } catch (error) {
          throw new TeamError('WORKTREE_CLEANUP_FAILED', `could not remove worktree ${worktree.path} for ${task.id}: ${errorText(error, 1200)}`)
        }
        worktree.removedAt = at
        delete worktree.cleanupError
        if (archivedCommit) worktree.cleanupCommit = archivedCommit
        else delete worktree.cleanupCommit
        task.updatedAt = at
        await this._saveState(config, state)
        await this._appendEvent({
          event: 'worktree_cleaned',
          taskId: task.id,
          role: 'pm',
          repoId,
          branch: worktree.branch,
          path: worktree.path,
          directory_existed: true,
          dirty_before: described.dirty === true,
          archived_commit: archivedCommit,
          discarded_changes: described.dirty === true && discardChanges,
          integrated: Boolean(worktree.integratedAt),
        })
        results.push({
          removed: true,
          already_removed: false,
          ...base,
          directory_existed: true,
          dirty_before: described.dirty === true,
          archived_changes: Boolean(archivedCommit),
          archived_commit: archivedCommit,
          discarded_changes: described.dirty === true && discardChanges,
          integrated: Boolean(worktree.integratedAt),
        })
      }
      const primary = results[0]
      return {
        ...primary,
        task_status: task.status,
        task_revision: task.revision,
        ...(results.length > 1 ? { worktrees: results } : {}),
      }
    })
  }
  async applyTeamTemplate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const template = args.template
      if (!template || typeof template !== 'object' || typeof template.id !== 'string' || typeof template.name !== 'string') {
        throw new TeamError('INVALID_ARGS', 'a normalized template is required')
      }
      const plan = buildTeamTemplateApplyPlan({
        template,
        currentRoles: config.roles,
        currentDefaultSteps: config.settings.defaultSteps,
        currentTicketTypes: config.ticket_types,
        tasks: state.tasks,
      })
      const allVersions = await this._listVersionsUnsafe()
      const activeVersions = allVersions
        .filter(version => ['active', 'verifying', 'release_ready'].includes(version.status))
      for (const version of activeVersions) {
        const protectedRoles = new Set([
          ...(version.policy?.gate_steps ?? []),
          ...(version.policy?.review_roles ?? []),
        ])
        for (const roleId of protectedRoles) {
          if (!plan.next_roles[roleId]?.assignable) {
            throw new TeamError('ROLE_IN_USE', `cannot apply this template while ${version.id} is active; it needs ${roleId} as an assignable gate/review role`)
          }
        }
      }
      const nextRoles = Object.fromEntries(Object.entries(plan.next_roles).map(([roleId, role]) => [
        roleId,
        { name: role.name, assignable: role.assignable },
      ]))
      const nextResourcePools = reconcileResourcePoolsForRoles(
        config.settings.resourcePools,
        nextRoles,
        config.settings.maxParallelWorkers,
      )
      const nextConfig = normalizeConfig({
        ...config,
        roles: nextRoles,
        settings: {
          ...config.settings,
          defaultSteps: plan.next_default_steps,
          resourcePools: nextResourcePools,
        },
        ticket_types: plan.next_ticket_types,
      }, config.project.name)
      await this._writeJson(this.configFile, nextConfig)
      const beforeEmployees = await this.ledger.readAllEmployees()
      for (const employee of beforeEmployees) {
        const keptRoles = employee.roles.filter(roleId => nextConfig.roles[roleId])
        if (keptRoles.length === employee.roles.length) continue
        await this.ledger.saveEmployee({
          ...employee,
          roles: keptRoles,
          enabled: keptRoles.length > 0 ? employee.enabled : false,
          wake: keptRoles.length > 0 ? employee.wake : { ...employee.wake, enabled: false },
          updatedAt: nowIso(),
        })
      }
      await this._ensureEmployeesUnsafe(nextConfig, {
        roleIds: Object.keys(nextConfig.roles),
        seeds: template.roles,
      })
      for (const employee of await this.ledger.readAllEmployees()) {
        const chat = await this.ledger.readEmployeeChat(employee.uid)
        if (!chat) continue
        const title = this._employeeChatTitle(employee, nextConfig)
        if (chat.title !== title) await this.ledger.saveEmployeeChat({ ...chat, title, updatedAt: nowIso() })
      }
      await this._writeBoard(nextConfig, state)
      await this._appendEvent({
        event: 'team_template_applied',
        role: 'pm',
        employeeUid: office.pmEmployeeUid ?? null,
        templateId: template.id,
        templateName: template.name,
        mode: plan.mode,
        rolesAdded: plan.roles_added,
        rolesUpdated: plan.roles_updated,
        rolesRemoved: plan.roles_removed,
        rolesKept: plan.roles_kept,
        assignmentWarnings: plan.assignment_warnings,
        ticketTypesAdded: plan.ticket_types_added,
        ticketTypesUpdated: plan.ticket_types_updated,
        ticketTypesRemoved: plan.ticket_types_removed,
      })
      return {
        template_id: template.id,
        template_name: template.name,
        mode: plan.mode,
        task_count: plan.task_count,
        roles_added: plan.roles_added,
        roles_updated: plan.roles_updated,
        roles_removed: plan.roles_removed,
        roles_kept: plan.roles_kept,
        assignment_warnings: plan.assignment_warnings,
        default_steps_before: plan.default_steps_before,
        default_steps: [...plan.next_default_steps],
        ticket_types: structuredClone(plan.next_ticket_types),
        ticket_types_added: plan.ticket_types_added,
        ticket_types_updated: plan.ticket_types_updated,
        ticket_types_removed: plan.ticket_types_removed,
        ticket_types_kept: plan.ticket_types_kept,
        title: office.title,
      }
    })
  }

  async getActiveWorkerForDispatch(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const { office } = await this._ensureOfficeUnsafe(config, sessionId)
      this._assertPrimarySession(office, sessionId)
      const workerName = assertString(args.workerName, 'workerName', { max: 64 })
      const task = state.tasks.find(item => item.status === 'active'
        && item.active?.kind === 'work'
        && item.active?.workerName === workerName)
      if (!task) {
        throw new TeamError('NO_ACTIVE_WORKER', `no active work claim for worker ${workerName}; call superteam_claim first and use its exact worker_name`)
      }
      if (task.active.dispatchedAt) {
        throw new TeamError('WORKER_ALREADY_DISPATCHED', `worker ${workerName} was already started at ${task.active.dispatchedAt}`)
      }
      const roleId = task.steps[task.currentIndex]
      const employees = await this.ledger.readAllEmployees()
      const employee = employees.find(item => item.uid === task.active.employeeUid) ?? null
      const model = task.active.model ?? this._modelForStep(config, task, task.currentIndex, employee)
      let instruction
      if (task.active.promptPath) {
        instruction = await fs.readFile(path.join(this.root, task.active.promptPath), 'utf8')
      } else {
        instruction = await this._prepareWorkPacket(config, task)
        await this._saveState(config, state)
      }
      return {
        task_id: task.id,
        role: roleId,
        employee_uid: task.active.employeeUid ?? null,
        employee_name: task.active.employeeName ?? employee?.name ?? null,
        worker_name: workerName,
        model,
        instruction,
        worktree_path: task.worktree?.path ?? null,
        worktree_branch: task.worktree?.branch ?? null,
        base_commit: task.active.baseCommit ?? task.worktree?.baseCommit ?? null,
      }
    })
  }

  async markWorkerDispatched(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const workerName = assertString(args.workerName, 'workerName', { max: 64 })
      const workerSessionId = args.workerSessionId === undefined || args.workerSessionId === null
        ? null
        : assertString(args.workerSessionId, 'workerSessionId', { max: 200 })
      const task = state.tasks.find(item => item.status === 'active'
        && item.active?.kind === 'work'
        && item.active?.workerName === workerName)
      if (!task) throw new TeamError('NO_ACTIVE_WORKER', `no active work claim for worker ${workerName}`)
      this._assertTaskRevision(task, args.expected_revision)
      const at = nowIso()
      task.active.dispatchedAt = at
      task.active.heartbeatAt = at
      task.active.leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
      if (workerSessionId) task.active.workerSessionId = workerSessionId
      task.updatedAt = at
      if (workerSessionId && task.active.employeeUid) {
        await this.ledger.rememberEmployeeSession(task.active.employeeUid, workerSessionId)
      }
      await this._saveState(config, state)
      return {
        task_id: task.id,
        revision: task.revision,
        worker_name: workerName,
        employee_uid: task.active.employeeUid ?? null,
        employee_name: task.active.employeeName ?? null,
        worker_session_id: task.active.workerSessionId ?? null,
        dispatched_at: task.active.dispatchedAt,
      }
    })
  }

  _roleTaskSummary(task) {
    const active = task.active
    const activeWork = task.status === 'active' && active?.kind === 'work'
    const activeDelivery = task.status === 'delivering' && active?.kind === 'delivery'
    let currentRole = task.steps[task.currentIndex] ?? null
    if (activeWork) currentRole = active.role ?? task.steps[active.index ?? task.currentIndex] ?? null
    if (['ready_delivery', 'delivering'].includes(task.status)) currentRole = 'pm'
    if (['delivered', 'cancelled'].includes(task.status)) currentRole = null
    return {
      id: task.id,
      revision: task.revision,
      title: task.title,
      status: task.status,
      priority: task.priority,
      type: task.type ?? 'task',
      reporter_role: task.reporter_role ?? 'pm',
      reporter_employee_uid: task.reporter_employee_uid ?? null,
      assignee_role: task.assignee_role ?? task.steps[task.currentIndex] ?? null,
      assignee_employee_uid: task.assignee_employee_uid ?? null,
      assignee_employee_name: active?.employeeName ?? null,
      step_assignees: [...(task.step_assignees ?? [])],
      assignee_roles: ticketAssigneeRoles(task),
      co_assignee_roles: [...(task.co_assignee_roles ?? [])],
      version_id: task.version_id ?? null,
      version_gate: task.version_gate === true,
      repo_id: task.repo_id ?? DEFAULT_REPO_ID,
      repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
      steps: [...task.steps],
      current_index: task.currentIndex,
      current_role: currentRole,
      current_employee_uid: activeWork
        ? active.employeeUid ?? null
        : ['pending', 'needs_human'].includes(task.status)
          ? task.assignee_employee_uid ?? null
          : activeDelivery
            ? active.employeeUid ?? null
            : null,
      current_employee_name: activeWork || activeDelivery ? active.employeeName ?? null : null,
      failures: task.failures,
      created_at: task.createdAt,
      updated_at: task.updatedAt,
      delivered_at: task.deliveredAt ?? null,
      active_worker: activeWork || activeDelivery ? {
        name: active.workerName || null,
        employee_uid: active.employeeUid ?? null,
        employee_name: active.employeeName ?? null,
        kind: active.kind,
        claimant: active.claimant ?? 'pm',
        seat_session_id: active.seatSessionId ?? null,
        step_index: activeWork ? (active.index ?? task.currentIndex) : null,
        attempt: active.attempt ?? null,
        started_at: active.startedAt ?? null,
        dispatched_at: active.dispatchedAt ?? null,
      } : null,
    }
  }

  _roleWorkStats(state, roleId) {
    let attempts = 0
    let done = 0
    let workMs = 0
    let timedSteps = 0
    let lastWorkAt = null
    for (const task of state.tasks) {
      for (const entry of task.history ?? []) {
        if (!entry || entry.role !== roleId || entry.index === null || entry.index === undefined) continue
        attempts += 1
        if (entry.outcome === 'done') done += 1
        let duration = null
        if (Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
          duration = entry.durationMs
        } else {
          const start = entry.startedAt ?? entry.claimedAt ?? entry.dispatchedAt
          if (typeof start === 'string' && typeof entry.finishedAt === 'string') {
            const diff = Date.parse(entry.finishedAt) - Date.parse(start)
            if (Number.isFinite(diff) && diff >= 0) duration = diff
          }
        }
        if (duration !== null) {
          workMs += duration
          timedSteps += 1
        }
        if (typeof entry.at === 'string' && (lastWorkAt === null || entry.at > lastWorkAt)) lastWorkAt = entry.at
      }
    }
    return { attempts, done, work_ms: workMs, timed_steps: timedSteps, last_work_at: lastWorkAt }
  }

  _roleActivity(state, roleId, recentLimit = 10) {
    const tasks = state.tasks
      .filter(task => roleId === 'pm'
        || task.steps.includes(roleId)
        || task.history?.some(entry => entry.role === roleId)
        || ticketAssigneeRoles(task).includes(roleId)
        || (task.reporter_role ?? 'pm') === roleId)
      .map(task => this._roleTaskSummary(task))
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')) || a.id.localeCompare(b.id))
    const currentTasks = tasks.filter(task => task.active_worker && task.current_role === roleId)
    const waiting = tasks.some(task => !['delivered', 'cancelled'].includes(task.status) && task.current_role === roleId)
    const assignedTickets = tasks.filter(task => ticketAssigneeRoles(task).includes(roleId) && !task.version_gate)
    const reportedTickets = tasks.filter(task => task.reporter_role === roleId && !ticketAssigneeRoles(task).includes(roleId) && !task.version_gate)
    return {
      status: currentTasks.length > 0 ? 'working' : waiting ? 'waiting' : 'idle',
      task_count: tasks.length,
      open_task_count: tasks.filter(task => !['delivered', 'cancelled'].includes(task.status)).length,
      current_tasks: currentTasks,
      recent_tasks: tasks.slice(0, recentLimit),
      assigned_tickets: assignedTickets.slice(0, 50),
      reported_tickets: reportedTickets.slice(0, 50),
      last_activity_at: tasks[0]?.updated_at ?? null,
    }
  }

  _employeeWorkStats(state, uid) {
    let attempts = 0
    let done = 0
    let workMs = 0
    let timedSteps = 0
    let lastWorkAt = null
    for (const task of state.tasks) {
      for (const entry of task.history ?? []) {
        if (!entry || entry.employee_uid !== uid || entry.index === null || entry.index === undefined) continue
        attempts += 1
        if (entry.outcome === 'done') done += 1
        let duration = null
        if (Number.isFinite(entry.durationMs) && entry.durationMs >= 0) duration = entry.durationMs
        else {
          const start = entry.startedAt ?? entry.claimedAt ?? entry.dispatchedAt
          if (typeof start === 'string' && typeof entry.finishedAt === 'string') {
            const diff = Date.parse(entry.finishedAt) - Date.parse(start)
            if (Number.isFinite(diff) && diff >= 0) duration = diff
          }
        }
        if (duration !== null) { workMs += duration; timedSteps += 1 }
        if (typeof entry.at === 'string' && (lastWorkAt === null || entry.at > lastWorkAt)) lastWorkAt = entry.at
      }
    }
    return { attempts, done, work_ms: workMs, timed_steps: timedSteps, last_work_at: lastWorkAt }
  }

  _employeeActivity(state, employee, recentLimit = 10) {
    const uid = employee.uid
    const isPm = employee.roles.includes('pm')
    const tasks = state.tasks
      .filter(task => isPm
        || task.active?.employeeUid === uid
        || task.assignee_employee_uid === uid
        || task.reporter_employee_uid === uid
        || (task.step_assignees ?? []).includes(uid)
        || (employee.enabled
          && task.steps?.[task.currentIndex]
          && employee.roles.includes(task.steps[task.currentIndex])
          && (!task.step_assignees?.[task.currentIndex] || task.step_assignees[task.currentIndex] === uid))
        || (task.co_assignee_roles ?? []).some(roleId => employee.roles.includes(roleId))
        || task.history?.some(entry => entry.employee_uid === uid))
      .map(task => this._roleTaskSummary(task))
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')) || a.id.localeCompare(b.id))
    const currentTasks = tasks.filter(task => task.current_employee_uid === uid
      && ['active', 'delivering'].includes(task.status))
    const waiting = tasks.some(task => !['delivered', 'cancelled'].includes(task.status)
      && (task.current_employee_uid === uid
        || (task.assignee_employee_uid === uid)
        || (employee.enabled && task.status === 'pending'
          && task.steps.slice(task.current_index).some((roleId, offset) => offset === 0 && employee.roles.includes(roleId))
          && (!task.step_assignees?.[task.current_index] || task.step_assignees[task.current_index] === uid))))
    const isEligibleNow = (task) => {
      if (!employee.enabled || ['delivered', 'cancelled'].includes(task.status)) return false
      const index = task.current_index
      const roleId = task.steps?.[index]
      if (!roleId || !employee.roles.includes(roleId)) return false
      const assigned = task.step_assignees?.[index] ?? null
      return !assigned || assigned === uid
    }
    const assignedTickets = tasks.filter(task => (task.assignee_employee_uid === uid
      || (task.step_assignees ?? []).includes(uid)
      || isEligibleNow(task)
      || (task.co_assignee_roles ?? []).some(roleId => employee.roles.includes(roleId))
      || (isPm && task.reporter_employee_uid === uid)) && !task.version_gate)
    const assignedIds = new Set(assignedTickets.map(task => task.id))
    const reportedTickets = tasks.filter(task => task.reporter_employee_uid === uid
      && !assignedIds.has(task.id)
      && !task.version_gate)
    return {
      status: currentTasks.length > 0 ? 'working' : waiting ? 'waiting' : 'idle',
      task_count: tasks.length,
      open_task_count: tasks.filter(task => !['delivered', 'cancelled'].includes(task.status)).length,
      current_tasks: currentTasks,
      recent_tasks: tasks.slice(0, recentLimit),
      assigned_tickets: assignedTickets.slice(0, 50),
      reported_tickets: reportedTickets.slice(0, 50),
      last_activity_at: tasks[0]?.updated_at ?? null,
    }
  }

  async employeeDetail(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        return { initialized: false, workspace: this.root, ledger: TEAM_DIR }
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const employee = this._resolveEmployeeTarget(config, employees, office, args.employee_uid)
      const uid = employee.uid
      const pageInteger = (field, fallback, min, max) => {
        const value = args[field] ?? fallback
        if (!Number.isSafeInteger(value) || value < min || value > max) {
          throw new TeamError('INVALID_ARGS', `${field} must be an integer between ${min} and ${max}`)
        }
        return value
      }
      const recordsOffset = pageInteger('records_offset', 0, 0, Number.MAX_SAFE_INTEGER)
      const recordsLimit = pageInteger('records_limit', 20, 1, 100)
      const memoryOffset = pageInteger('memory_offset', 0, 0, Number.MAX_SAFE_INTEGER)
      const memoryLimit = pageInteger('memory_limit', 12000, 1, 60000)
      const state = await this._readStateUnsafe()
      validateState(state)
      const records = []
      for (const task of state.tasks) {
        for (const [historyIndex, entry] of (task.history ?? []).entries()) {
          if (entry.employee_uid !== uid) continue
          records.push({
            id: `${task.id}:${historyIndex}`,
            task_id: task.id,
            task_title: task.title,
            task_status: task.status,
            at: entry.at ?? null,
            step_index: entry.index,
            role: entry.role,
            role_name: config.roles[entry.role]?.name ?? entry.role,
            employee_uid: entry.employee_uid,
            employee_name: entry.employee_name ?? employee.name,
            outcome: entry.outcome,
            summary: entry.summary ?? '',
            evidence: entry.evidence ?? '',
            risks: entry.risks ?? '',
            ...(entry.baseCommit ? { base_commit: entry.baseCommit } : {}),
            ...(entry.claimedAt ? { claimed_at: entry.claimedAt } : {}),
            ...(entry.dispatchedAt ? { dispatched_at: entry.dispatchedAt } : {}),
            ...(entry.finishedAt ? { finished_at: entry.finishedAt } : {}),
            ...(entry.durationMs !== undefined && entry.durationMs !== null ? { duration_ms: entry.durationMs } : {}),
            ...(entry.model ? { model: entry.model } : {}),
            ...(entry.metrics ? { metrics: entry.metrics } : {}),
            history_index: historyIndex,
          })
        }
      }
      records.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? ''))
        || a.task_id.localeCompare(b.task_id) || b.history_index - a.history_index)
      const memory = await this._readEmployeeMemory(uid)
      let memoryEnd = Math.min(memory.length, memoryOffset + memoryLimit)
      if (/[\uD800-\uDBFF]/.test(memory.charAt(memoryEnd - 1)) && /[\uDC00-\uDFFF]/.test(memory.charAt(memoryEnd))) memoryEnd += 1
      const memoryContent = memory.slice(memoryOffset, memoryEnd)
      const chat = await this.ledger.readEmployeeChat(uid)
      const primaryPm = uid === this._primaryPmUid(employees, office)
      const effectiveChat = chat ?? (primaryPm && office?.pmSessionId ? {
        sessionId: office.pmSessionId,
        title: office.title ?? `PM · ${config.project.name}`,
        createdAt: null,
        updatedAt: office.updatedAt ?? null,
      } : null)
      const mail = await this.ledger.readEmployeeMail(uid)
      const memoryHistory = (await this.ledger.readEmployeeMemoryHistory(uid)).slice(-MEMORY_HISTORY_LIMIT)
      return {
        initialized: true,
        workspace: this.root,
        employee: this._publicEmployee(employee, config, office),
        employee_chat: this._publicEmployeeChat(config, employee, effectiveChat, office),
        activity: this._employeeActivity(state, employee),
        stats: { work: this._employeeWorkStats(state, uid) },
        mail: {
          pending: mail.filter(message => !message.readAt).length,
          recent: mail.slice(-20).map(message => this._publicEmployeeMail(message)),
        },
        records: {
          items: records.slice(recordsOffset, recordsOffset + recordsLimit).map(({ history_index, ...record }) => record),
          total: records.length,
          offset: recordsOffset,
          limit: recordsLimit,
          has_more: recordsOffset + recordsLimit < records.length,
        },
        memory: {
          content: memoryContent,
          chars: memory.length,
          offset: memoryOffset,
          limit: memoryLimit,
          has_more: memoryOffset + memoryContent.length < memory.length,
          history_count: memoryHistory.length,
        },
      }
    })
  }

  _normalizeTaskView(raw, fieldDefinitions = [], ticketTypeKeys = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const id = typeof raw.id === 'string' && TASK_VIEW_ID_RE.test(raw.id) ? raw.id : null
    const name = compactString(raw.name)
    if (!id || !name || name.length > 40) return null
    const layout = TASK_VIEW_LAYOUTS.includes(raw.layout) ? raw.layout : 'list'
    const source = raw.filters && typeof raw.filters === 'object' && !Array.isArray(raw.filters) ? raw.filters : {}
    const status = typeof source.status === 'string' && TASK_VIEW_STATUSES.includes(source.status) ? source.status : 'all'
    const allowedTypes = Array.isArray(ticketTypeKeys) ? ticketTypeKeys : null
    const type = typeof source.type === 'string'
      && (source.type === 'all' || (allowedTypes ? allowedTypes.includes(source.type) : TICKET_TYPE_KEY_RE.test(source.type)))
      ? source.type
      : 'all'
    const label = typeof source.label === 'string' && source.label.trim() && source.label.trim().length <= 40
      ? source.label.trim()
      : 'all'
    const query = typeof source.query === 'string' ? source.query.slice(0, 200) : ''
    const filters = { status, type, label, query }
    const customFieldFilters = sanitizeTaskViewCustomFieldFilters(source.custom_fields, fieldDefinitions)
    if (Object.keys(customFieldFilters).length > 0) filters.custom_fields = customFieldFilters
    return {
      id,
      name,
      layout,
      filters,
      created_at: typeof raw.created_at === 'string' ? raw.created_at : null,
      updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : null,
    }
  }

  async _readTaskViewsUnsafe(fieldDefinitions = null, ticketTypeKeys = null) {
    const fields = fieldDefinitions ?? await this._readTicketFieldsUnsafe()
    const raw = await this._readJson(this.taskViewsFile, () => ({ schemaVersion: 1, views: [] }))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || (raw.schemaVersion !== undefined && raw.schemaVersion !== 1)
      || (raw.views !== undefined && !Array.isArray(raw.views))) {
      throw new TeamError('TASK_VIEWS_INVALID', '.super-team/task-views.json is malformed or has an unsupported schemaVersion')
    }
    const views = []
    const seen = new Set()
    for (const entry of raw.views ?? []) {
      const view = this._normalizeTaskView(entry, fields, ticketTypeKeys)
      if (!view || seen.has(view.id)) continue
      seen.add(view.id)
      views.push(view)
    }
    return views
  }

  async saveTaskView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const name = assertString(args.name, 'name', { max: 40 })
      const layout = args.layout === undefined ? 'list' : args.layout
      if (!TASK_VIEW_LAYOUTS.includes(layout)) {
        throw new TeamError('INVALID_ARGS', `layout must be one of ${TASK_VIEW_LAYOUTS.join(', ')}`)
      }
      const rawFilters = args.filters && typeof args.filters === 'object' && !Array.isArray(args.filters) ? args.filters : {}
      const status = rawFilters.status === undefined ? 'all' : rawFilters.status
      if (!TASK_VIEW_STATUSES.includes(status)) {
        throw new TeamError('INVALID_ARGS', `filters.status must be one of ${TASK_VIEW_STATUSES.join(', ')}`)
      }
      const type = rawFilters.type === undefined ? 'all' : rawFilters.type
      const typeKeys = config.ticket_types.map(item => item.key)
      if (type !== 'all' && !typeKeys.includes(type)) {
        throw new TeamError('INVALID_ARGS', `filters.type must be all or one of ${typeKeys.join(', ')}`)
      }
      const label = rawFilters.label === undefined || rawFilters.label === null || rawFilters.label === ''
        ? 'all'
        : assertString(rawFilters.label, 'label', { max: 40 })
      const query = assertString(rawFilters.query === undefined ? '' : rawFilters.query, 'query', { required: false, max: 200 })
      const fieldDefinitions = await this._readTicketFieldsUnsafe()
      const customFieldFilters = normalizeTaskViewCustomFieldFilters(rawFilters.custom_fields, fieldDefinitions)
      const filters = { status, type, label, query }
      if (Object.keys(customFieldFilters).length > 0) filters.custom_fields = customFieldFilters
      const views = await this._readTaskViewsUnsafe(fieldDefinitions, typeKeys)
      const at = nowIso()
      const index = views.findIndex(view => view.name.toLowerCase() === name.toLowerCase())
      let view
      if (index >= 0) {
        view = { ...views[index], name, layout, filters, updated_at: at }
        views[index] = view
      } else {
        if (views.length >= MAX_TASK_VIEWS) {
          throw new TeamError('TASK_VIEW_LIMIT', `at most ${MAX_TASK_VIEWS} saved views are supported`)
        }
        const nextNumber = views.reduce((max, item) => Math.max(max, Number(item.id.slice(1))), 0) + 1
        view = {
          id: `W${String(nextNumber).padStart(4, '0')}`,
          name,
          layout,
          filters,
          created_at: at,
          updated_at: at,
        }
        views.push(view)
      }
      await this._writeJson(this.taskViewsFile, { schemaVersion: 1, views })
      return { view, views }
    })
  }

  async deleteTaskView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const viewId = assertString(args.view_id, 'view_id', { max: 40 })
      if (!TASK_VIEW_ID_RE.test(viewId)) throw new TeamError('INVALID_ARGS', 'view_id must look like W0001')
      const views = await this._readTaskViewsUnsafe(null, config.ticket_types.map(type => type.key))
      const remaining = views.filter(view => view.id !== viewId)
      if (remaining.length === views.length) throw new TeamError('TASK_VIEW_NOT_FOUND', `no saved view ${viewId}`)
      await this._writeJson(this.taskViewsFile, { schemaVersion: 1, views: remaining })
      return { deleted: viewId, views: remaining }
    })
  }

  async moveTaskView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const viewId = assertString(args.view_id, 'view_id', { max: 40 })
      if (!TASK_VIEW_ID_RE.test(viewId)) throw new TeamError('INVALID_ARGS', 'view_id must look like W0001')
      const direction = args.direction
      if (!['up', 'down'].includes(direction)) throw new TeamError('INVALID_ARGS', 'direction must be up or down')
      const views = await this._readTaskViewsUnsafe(null, config.ticket_types.map(type => type.key))
      const index = views.findIndex(view => view.id === viewId)
      if (index < 0) throw new TeamError('TASK_VIEW_NOT_FOUND', `no saved view ${viewId}`)
      const swapWith = direction === 'up' ? index - 1 : index + 1
      if (swapWith < 0 || swapWith >= views.length) return { moved: false, views }
      const next = views.slice()
      const current = next[index]
      next[index] = next[swapWith]
      next[swapWith] = current
      await this._writeJson(this.taskViewsFile, { schemaVersion: 1, views: next })
      return { moved: true, view: next[swapWith], views: next }
    })
  }

  _publicSharedViewsUnsafe(rawViews, fieldDefinitions, ticketTypeKeys = null) {
    return rawViews.map(view => {
      const allowedTypes = Array.isArray(ticketTypeKeys) ? ticketTypeKeys : null
      const type = view.filters.type === 'all' || !allowedTypes || allowedTypes.includes(view.filters.type)
        ? view.filters.type
        : 'all'
      const filters = {
        status: view.filters.status,
        type,
        label: view.filters.label,
        query: view.filters.query,
      }
      const custom = sanitizeTaskViewCustomFieldFilters(view.filters.custom_fields, fieldDefinitions)
      if (Object.keys(custom).length > 0) filters.custom_fields = custom
      return {
        id: view.id,
        name: view.name,
        layout: view.layout,
        filters,
        origin_project: view.origin_project,
        can_remove: view.origin_root === this.root,
        created_at: view.created_at ?? null,
        updated_at: view.updated_at ?? null,
      }
    })
  }

  async _readSharedTaskViewsUnsafe(fieldDefinitions, ticketTypeKeys = null) {
    const library = new SharedViewLibrary({ file: this.sharedViewsFile })
    return this._publicSharedViewsUnsafe(await library.list(), fieldDefinitions, ticketTypeKeys)
  }

  async listSharedTaskViews() {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const fieldDefinitions = await this._readTicketFieldsUnsafe()
      return { shared_task_views: await this._readSharedTaskViewsUnsafe(fieldDefinitions, config.ticket_types.map(type => type.key)) }
    })
  }

  async shareTaskView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const viewId = assertString(args.view_id, 'view_id', { max: 40 })
      if (!TASK_VIEW_ID_RE.test(viewId)) throw new TeamError('INVALID_ARGS', 'view_id must look like W0001')
      const fieldDefinitions = await this._readTicketFieldsUnsafe()
      const typeKeys = config.ticket_types.map(type => type.key)
      const views = await this._readTaskViewsUnsafe(fieldDefinitions, typeKeys)
      const view = views.find(item => item.id === viewId)
      if (!view) throw new TeamError('TASK_VIEW_NOT_FOUND', `no saved view ${viewId}`)
      const library = new SharedViewLibrary({ file: this.sharedViewsFile })
      const result = await library.publish(view, { originRoot: this.root, originProject: config.project.name })
      const shared = this._publicSharedViewsUnsafe(result.views, fieldDefinitions, typeKeys)
      return {
        created: result.created,
        shared_view: shared.find(item => item.id === result.view.id) ?? null,
        shared_task_views: shared,
      }
    })
  }

  async removeSharedTaskView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const viewId = assertString(args.view_id, 'view_id', { max: 40 })
      if (!/^S\d{4,}$/.test(viewId)) throw new TeamError('INVALID_ARGS', 'view_id must look like S0001')
      const fieldDefinitions = await this._readTicketFieldsUnsafe()
      const library = new SharedViewLibrary({ file: this.sharedViewsFile })
      const result = await library.remove(viewId, { originRoot: this.root })
      return {
        removed: result.removed.id,
        shared_task_views: this._publicSharedViewsUnsafe(result.views, fieldDefinitions, config.ticket_types.map(type => type.key)),
      }
    })
  }

  async _readTicketFieldsUnsafe() {
    let raw
    try {
      raw = await this._readJson(this.ticketFieldsFile, () => ({ schemaVersion: 1, fields: [] }))
    } catch (error) {
      if (error instanceof TeamError && error.code === 'JSON_INVALID') {
        throw new TeamError('TICKET_FIELDS_INVALID', '.super-team/ticket-fields.json is not valid JSON')
      }
      throw error
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || (raw.schemaVersion !== undefined && raw.schemaVersion !== 1)
      || (raw.fields !== undefined && !Array.isArray(raw.fields))) {
      throw new TeamError('TICKET_FIELDS_INVALID', '.super-team/ticket-fields.json is malformed or has an unsupported schemaVersion')
    }
    if ((raw.fields ?? []).length > MAX_TICKET_FIELDS) {
      throw new TeamError('TICKET_FIELDS_INVALID', `.super-team/ticket-fields.json exceeds the limit of ${MAX_TICKET_FIELDS} fields`)
    }
    const fields = []
    const seen = new Set()
    for (const entry of raw.fields ?? []) {
      const field = normalizeTicketFieldInput(entry)
      if (seen.has(field.key)) {
        throw new TeamError('TICKET_FIELDS_INVALID', `.super-team/ticket-fields.json has duplicate field key "${field.key}"`)
      }
      seen.add(field.key)
      fields.push(field)
    }
    return fields
  }

  async listTicketFields() {
    return this._lock(async () => {
      await this._initUnsafe()
      return { fields: await this._readTicketFieldsUnsafe() }
    })
  }

  async saveTicketField(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const field = normalizeTicketFieldInput({
        key: args.key,
        label: args.label,
        type: args.type,
        options: args.options,
        option_colors: args.option_colors,
        description: args.description,
      }, 'INVALID_ARGS')
      const fields = await this._readTicketFieldsUnsafe()
      const index = fields.findIndex(item => item.key === field.key)
      if (index >= 0) {
        for (const task of state.tasks) {
          const values = task.custom_fields && typeof task.custom_fields === 'object' && !Array.isArray(task.custom_fields)
            ? task.custom_fields
            : {}
          if (!Object.prototype.hasOwnProperty.call(values, field.key)) continue
          try {
            normalizeTicketFieldValue(field, values[field.key])
          } catch (error) {
            if (!(error instanceof TeamError)) throw error
            throw new TeamError('TICKET_FIELD_INCOMPATIBLE', `existing value of field "${field.key}" on ${task.id} no longer fits the updated definition; clear it before changing the type or options`)
          }
        }
        for (const view of await this._readTaskViewsUnsafe(fields, config.ticket_types.map(type => type.key))) {
          const condition = view.filters.custom_fields?.[field.key]
          if (condition === undefined) continue
          try {
            normalizeTicketFieldValue(field, condition)
          } catch (error) {
            if (!(error instanceof TeamError)) throw error
            throw new TeamError('TICKET_FIELD_INCOMPATIBLE', `saved view ${view.id} filters field "${field.key}" with a value that no longer fits the updated definition; update or remove that view filter first`)
          }
        }
        fields[index] = field
      } else {
        if (fields.length >= MAX_TICKET_FIELDS) {
          throw new TeamError('TICKET_FIELD_LIMIT', `at most ${MAX_TICKET_FIELDS} custom fields are supported`)
        }
        fields.push(field)
      }
      await this._writeJson(this.ticketFieldsFile, { schemaVersion: 1, fields })
      return { field, created: index < 0, fields }
    })
  }

  async deleteTicketField(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const key = typeof args.key === 'string' ? args.key.trim() : ''
      if (!TICKET_FIELD_KEY_RE.test(key)) throw new TeamError('INVALID_ARGS', 'key must be an existing custom field key')
      const fields = await this._readTicketFieldsUnsafe()
      if (!fields.some(field => field.key === key)) {
        throw new TeamError('TICKET_FIELD_NOT_FOUND', `no custom field "${key}"`)
      }
      const inUse = state.tasks.filter(task => task.custom_fields
        && typeof task.custom_fields === 'object'
        && Object.prototype.hasOwnProperty.call(task.custom_fields, key))
      const viewsUsingField = (await this._readTaskViewsUnsafe(fields, config.ticket_types.map(type => type.key)))
        .filter(view => view.filters.custom_fields && Object.prototype.hasOwnProperty.call(view.filters.custom_fields, key))
      if (inUse.length > 0 || viewsUsingField.length > 0) {
        const references = []
        if (inUse.length > 0) references.push(`set on ${inUse.map(task => task.id).join(', ')}`)
        if (viewsUsingField.length > 0) references.push(`used by saved view filters ${viewsUsingField.map(view => view.id).join(', ')}`)
        throw new TeamError('TICKET_FIELD_IN_USE', `custom field "${key}" is ${references.join(' and ')}; clear those references before deleting it`)
      }
      const remaining = fields.filter(field => field.key !== key)
      await this._writeJson(this.ticketFieldsFile, { schemaVersion: 1, fields: remaining })
      return { deleted: key, fields: remaining }
    })
  }

  async saveTicketType(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const type = normalizeTicketTypeDefinition({
        key: args.key,
        label: args.label,
        description: args.description,
        color: args.color,
        steps: args.steps,
      }, config.roles, config.settings.defaultSteps, { errorCode: 'INVALID_ARGS' })
      const ticketTypes = [...config.ticket_types]
      const index = ticketTypes.findIndex(item => item.key === type.key)
      const created = index < 0
      if (created) {
        if (ticketTypes.length >= MAX_TICKET_TYPES) {
          throw new TeamError('TICKET_TYPE_LIMIT', `at most ${MAX_TICKET_TYPES} ticket types are supported`)
        }
        ticketTypes.push(type)
      } else {
        ticketTypes[index] = type
      }
      config.ticket_types = ticketTypes
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'ticket_type_saved', role: 'pm', key: type.key, created })
      return { type, created, ticket_types: ticketTypes }
    })
  }

  async deleteTicketType(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const key = typeof args.key === 'string' ? args.key.trim() : ''
      if (!TICKET_TYPE_KEY_RE.test(key)) throw new TeamError('INVALID_ARGS', 'key must be an existing ticket type key')
      const ticketTypes = Array.isArray(config.ticket_types) ? config.ticket_types : []
      if (!ticketTypes.some(item => item.key === key)) {
        throw new TeamError('TICKET_TYPE_NOT_FOUND', `no ticket type "${key}"`)
      }
      if (ticketTypes.length <= 1) {
        throw new TeamError('TICKET_TYPE_LAST', 'at least one ticket type must remain')
      }
      const inUse = state.tasks.filter(task => (task.type ?? 'task') === key)
      if (inUse.length > 0) {
        throw new TeamError('TICKET_TYPE_IN_USE', `ticket type "${key}" is used by ${inUse.map(task => task.id).join(', ')}; change those tickets before deleting it`)
      }
      const remaining = ticketTypes.filter(item => item.key !== key)
      config.ticket_types = remaining
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'ticket_type_deleted', role: 'pm', key })
      return { deleted: key, ticket_types: remaining }
    })
  }

  async panelSnapshot(args = {}) {
    return this._lock(async () => {
      const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : undefined
      if (!(await fileExists(this.configFile))) {
        return {
          initialized: false,
          workspace: this.root,
          ledger: TEAM_DIR,
          session_id: sessionId ?? null,
        }
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readStateUnsafe()
      validateState(state)
      const panelIteration = await this._readIterationStateUnsafe(config)
      const panelVersions = await this._listVersionsUnsafe()
      const panelTicketFields = await this._readTicketFieldsUnsafe()
      const panelTicketTypeKeys = config.ticket_types.map(type => type.key)
      const panelTaskViews = await this._readTaskViewsUnsafe(panelTicketFields, panelTicketTypeKeys)
      const panelSharedTaskViews = args.include_shared_views === true
        ? await this._readSharedTaskViewsUnsafe(panelTicketFields, panelTicketTypeKeys)
        : null
      const iterationSummary = buildIterationSummary({
        policy: config.iteration,
        iteration: panelIteration,
        versions: panelVersions,
        tasks: state.tasks,
      })
      const office = await this._readOfficeUnsafe()
      const pmSessionId = office?.pmSessionId ?? null
      const isPrimaryPm = Boolean(sessionId && pmSessionId && pmSessionId === sessionId)
      const employees = await this.ledger.readAllEmployees()
      const primaryPmUid = this._primaryPmUid(employees, office)
      const employeeByUid = new Map(employees.map(employee => [employee.uid, employee]))
      const employeesPublic = []
      for (const employee of employees) {
        const memoryRow = await this.ledger.readEmployeeMemory(employee.uid)
        employeesPublic.push({
          ...this._publicEmployee(employee, config, office),
          activity: this._employeeActivity(state, employee, 3),
          stats: { work: this._employeeWorkStats(state, employee.uid) },
          memory_chars: countChars(memoryRow?.content ?? ''),
          memory_needs_compaction: countChars(memoryRow?.content ?? '') > config.settings.memoryWarnChars,
        })
      }
      const roles = Object.entries(config.roles).map(([roleId, role]) => ({
        role: roleId,
        name: role.name,
        assignable: role.assignable,
        employee_uids: employees.filter(employee => employee.roles.includes(roleId)).map(employee => employee.uid),
      }))
      const tasks = state.tasks.map(task => {
        const activeRole = task.status === 'active'
          ? (task.steps[task.active?.index ?? task.currentIndex] ?? null)
          : task.status === 'needs_human'
            ? null
            : task.status === 'ready_delivery' || task.status === 'delivering'
              ? 'pm'
              : (task.steps[task.currentIndex] ?? null)
        return {
          id: task.id,
          revision: task.revision,
          title: task.title,
          status: task.status,
          priority: task.priority,
          steps: [...task.steps],
          write_scopes: [...(task.write_scopes ?? [])],
          exclusive_scopes: [...(task.exclusive_scopes ?? [])],
          depends_on: [...(task.depends_on ?? [])],
          dependencies_ready: this._dependenciesSatisfied(task, state),
          current_index: task.currentIndex,
          current_role: activeRole,
          current_employee_uid: task.status === 'active'
            ? task.active?.employeeUid ?? null
            : ['ready_delivery', 'delivering'].includes(task.status)
              ? primaryPmUid
              : ['delivered', 'cancelled'].includes(task.status)
                ? null
                : task.assignee_employee_uid ?? null,
          current_employee_name: (() => {
            const uid = task.status === 'active'
              ? task.active?.employeeUid
              : ['ready_delivery', 'delivering'].includes(task.status)
                ? primaryPmUid
                : ['delivered', 'cancelled'].includes(task.status)
                  ? null
                  : task.assignee_employee_uid
            return uid ? employeeByUid.get(uid)?.name ?? task.active?.employeeName ?? null : null
          })(),
          failures: task.failures,
          failure_stats: task.failureStats ? { ...task.failureStats } : { consecutive: task.failures, total: task.failures },
          prework: structuredClone(task.prework ?? []),
          question: task.gate?.question ?? null,
          gate_options: Array.isArray(task.gate?.options) ? [...task.gate.options] : [],
          gate_resume_status: task.gate?.resumeStatus ?? null,
          reopen_status: task.closed_gate ? 'needs_human' : 'pending',
          created_at: task.createdAt,
          updated_at: task.updatedAt,
          delivered_at: task.deliveredAt ?? null,
          delivery_path: task.deliveryPath ?? null,
          version_id: task.version_id ?? null,
          version_gate: task.version_gate === true,
          repo_id: task.repo_id ?? DEFAULT_REPO_ID,
          repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
          reporter_role: task.reporter_role ?? 'pm',
          reporter_employee_uid: task.reporter_employee_uid ?? null,
          assignee_role: task.assignee_role ?? task.steps[task.currentIndex] ?? null,
          assignee_employee_uid: task.assignee_employee_uid ?? null,
          assignee_employee_name: task.assignee_employee_uid ? employeeByUid.get(task.assignee_employee_uid)?.name ?? null : null,
          step_assignees: [...(task.step_assignees ?? [])],
          assignee_roles: ticketAssigneeRoles(task),
          co_assignee_roles: [...(task.co_assignee_roles ?? [])],
          cancelled_at: task.cancelled_at ?? null,
          type: task.type ?? 'task',
          severity: task.severity ?? null,
          labels: [...(task.labels ?? [])],
          parent_id: task.parent_id ?? null,
          relations: (task.relations ?? []).map(relation => ({ ...relation })),
          resolution: task.resolution ?? null,
          closed_by: task.closed_by ?? null,
          custom_fields: { ...(task.custom_fields ?? {}) },
          worktree: task.worktree ? { ...task.worktree } : null,
          extra_worktrees: (task.extra_worktrees ?? []).map(worktree => ({ ...worktree })),
          integration: task.integration ? { ...task.integration } : null,
          integration_failures: (task.integrationFailures ?? []).slice(-3),
        }
      })
      const summary = {
        pending: state.tasks.filter(task => task.status === 'pending').length,
        active: state.tasks.filter(task => task.status === 'active').length,
        delivering: state.tasks.filter(task => task.status === 'delivering').length,
        ready_delivery: state.tasks.filter(task => task.status === 'ready_delivery').length,
        needs_human: state.tasks.filter(task => task.status === 'needs_human').length,
        delivered: state.tasks.filter(task => task.status === 'delivered').length,
        cancelled: state.tasks.filter(task => task.status === 'cancelled').length,
      }
      const memory = []
      for (const employee of employeesPublic) {
        memory.push({
          employee_uid: employee.uid,
          employee_name: employee.name,
          chars: employee.memory_chars,
          needs_compaction: employee.memory_needs_compaction,
        })
      }
      return {
        initialized: true,
        workspace: this.root,
        ledger: TEAM_DIR,
        session_id: sessionId ?? null,
        project: { ...config.project },
        office: {
          title: office?.title ?? `PM · ${config.project.name}`,
          pm_session_id: pmSessionId,
          pm_employee_uid: primaryPmUid,
          office_bound: Boolean(office),
          is_primary_pm: isPrimaryPm,
          last_seen_at: office?.lastSeenAt ?? null,
          tick: office?.tick ?? null,
        },
        roles,
        employees: employeesPublic,
        repos: this._repos(config).map(repo => this._repoPublic(repo, config)),
        default_repo_id: DEFAULT_REPO_ID,
        release_repo_id: this._releaseRepoId(config),
        default_steps: [...config.settings.defaultSteps],
        settings: {
          maxFailures: config.settings.maxFailures,
          memoryWarnChars: config.settings.memoryWarnChars,
          memoryMaxEntries: config.settings.memoryMaxEntries,
          memoryRetentionDays: config.settings.memoryRetentionDays,
          staleAfterMinutes: config.settings.staleAfterMinutes,
          maxParallelWorkers: config.settings.maxParallelWorkers,
          integrationCommand: config.settings.integrationCommand,
          integrationTimeoutMs: config.settings.integrationTimeoutMs,
          roleConcurrency: { ...config.settings.roleConcurrency },
          lockLeaseMinutes: config.settings.lockLeaseMinutes,
          writeScopeMode: config.settings.writeScopeMode,
          resourcePools: structuredClone(config.settings.resourcePools ?? {}),
          maxItemsPerVersion: config.settings.maxItemsPerVersion ?? null,
        },
        tasks,
        task_views: panelTaskViews,
        ...(panelSharedTaskViews ? { shared_task_views: panelSharedTaskViews } : {}),
        ticket_fields: panelTicketFields,
        ticket_types: structuredClone(config.ticket_types),
        summary,
        iteration: iterationSummary,
        memory,
        board: path.relative(this.root, this.boardFile),
      }
    })
  }

  _versionDir(versionId) {
    return path.join(this.versionsDir, versionId)
  }

  _versionFile(versionId) {
    return path.join(this._versionDir(versionId), 'version.json')
  }

  _versionReleaseFile(versionId) {
    return path.join(this._versionDir(versionId), 'release.md')
  }

  _assertVersionId(value, field = 'version_id') {
    const id = assertString(value, field, { max: 40 })
    if (!isVersionId(id)) throw new TeamError('INVALID_ARGS', `${field} must look like V0001`)
    return id
  }

  _assertVersionRevision(version, expectedRevision) {
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new TeamError('INVALID_ARGS', 'expected_revision is required for version changes and must be a positive integer')
    }
    if (version.revision !== expectedRevision) {
      throw new TeamError('VERSION_STALE_REVISION', `version ${version.id} is at revision ${version.revision}, not ${expectedRevision}; re-read it and retry`)
    }
  }

  async _readIterationStateUnsafe(config) {
    const raw = await this._readJson(this.iterationStateFile, () => null)
    return normalizeIterationState(raw, config.iteration)
  }

  async _writeIterationStateUnsafe(iteration) {
    await this._writeJson(this.iterationStateFile, iteration)
  }

  async _readVersionUnsafe(versionId) {
    const raw = await this.ledger.readVersion(versionId)
    if (!raw) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
    return normalizeVersion(raw)
  }

  async _listVersionsUnsafe() {
    return sortVersions((await this.ledger.readAllVersions()).map(version => normalizeVersion(version)))
  }

  async _writeVersionUnsafe(version) {
    await this.ledger.writeVersion(version)
  }

  async _nextVersionIdUnsafe() {
    const versions = await this._listVersionsUnsafe()
    const nextNumber = Math.max(
      versions.reduce((max, version) => Math.max(max, versionIdNumber(version.id)), 0) + 1,
      await this.ledger.versionNumberFloor(),
    )
    return `V${String(nextNumber).padStart(4, '0')}`
  }

  _iterationPolicySnapshot(policy) {
    return {
      min_interval_days: policy.cadence.min_interval_days,
      release_approval: policy.release.approval,
      gate_steps: [...policy.release.gate_steps],
      review_roles: [...policy.release.review_roles],
      max_items_per_version: policy.scope.max_items_per_version,
      watchdog: { ...policy.watchdog },
    }
  }

  _versionItemLimit(config, version = null) {
    const explicit = version?.max_items_per_version
    if (Number.isInteger(explicit) && explicit > 0) return explicit
    const policy = version?.policy?.max_items_per_version
    if (Number.isInteger(policy) && policy > 0) return policy
    if (Number.isInteger(config.settings.maxItemsPerVersion) && config.settings.maxItemsPerVersion > 0) {
      return config.settings.maxItemsPerVersion
    }
    return config.iteration.scope.max_items_per_version
  }

  _normalizeVersionMaxItems(value, field = 'max_items_per_version') {
    if (value === null) return null
    if (!Number.isInteger(value) || value < 1 || value > MAX_ITEMS_PER_VERSION_LIMIT) {
      throw new TeamError('INVALID_ARGS', `${field} must be null or an integer between 1 and ${MAX_ITEMS_PER_VERSION_LIMIT}`)
    }
    return value
  }

  _normalizeVersionTicketIdsUnsafe(config, state, rawTicketIds, { maxTickets = undefined } = {}) {
    if (!Array.isArray(rawTicketIds)) throw new TeamError('VERSION_TICKET_INVALID', 'ticket_ids must be an array')
    const limit = maxTickets === null || maxTickets === undefined ? this._versionItemLimit(config) : maxTickets
    if (Number.isInteger(limit) && rawTicketIds.length > limit) {
      throw new TeamError('VERSION_TOO_LARGE', `a version may contain at most ${limit} tickets`)
    }
    const ticketIds = []
    const seen = new Set()
    for (const raw of rawTicketIds) {
      const id = assertString(raw, 'ticket_ids[]', { max: 40 })
      if (!/^T\d+$/.test(id)) throw new TeamError('VERSION_TICKET_INVALID', `invalid ticket id ${JSON.stringify(id)}`)
      if (seen.has(id)) throw new TeamError('VERSION_TICKET_INVALID', `duplicate ticket id ${id}`)
      seen.add(id)
      const task = state.tasks.find(item => item.id === id)
      if (!task) throw new TeamError('VERSION_TICKET_NOT_FOUND', `ticket ${id} does not exist`)
      ticketIds.push(id)
    }
    return ticketIds
  }

  _assertVersionTicketsAttachableUnsafe(state, version, ticketIds, versions = []) {
    for (const ticketId of ticketIds) {
      const task = state.tasks.find(item => item.id === ticketId)
      if (!task) throw new TeamError('VERSION_TICKET_NOT_FOUND', `ticket ${ticketId} does not exist`)
      if (task.version_gate) throw new TeamError('VERSION_TICKET_INVALID', `ticket ${ticketId} is a release-gate task and cannot be added to a version plan`)
      if (task.version_id && task.version_id !== version.id) {
        const owner = versions.find(item => item.id === task.version_id)
        if (!owner || !['released', 'cancelled'].includes(owner.status)) {
          throw new TeamError('TICKET_ALREADY_VERSIONED', `ticket ${ticketId} already belongs to version ${task.version_id}; remove it there first`)
        }
      }
      if (task.status === 'cancelled') {
        throw new TeamError('VERSION_TICKET_INVALID', `ticket ${ticketId} is cancelled and cannot be added to a version plan`)
      }
    }
  }

  _applyVersionTicketLinksUnsafe(state, version, ticketIds, now = nowIso()) {
    const next = new Set(ticketIds)
    const attached = []
    const detached = []
    for (const task of state.tasks) {
      if (task.version_id !== version.id || task.version_gate) continue
      if (!next.has(task.id)) {
        task.version_id = null
        task.updatedAt = now
        detached.push(task.id)
      }
    }
    for (const ticketId of ticketIds) {
      const task = state.tasks.find(item => item.id === ticketId)
      if (!task) continue
      if (task.version_id !== version.id) {
        task.version_id = version.id
        task.updatedAt = now
        attached.push(task.id)
      }
    }
    return { attached, detached }
  }

  _createVersionGateTaskUnsafe(config, state, version, now = nowIso()) {
    const existing = state.tasks.find(task => task.version_id === version.id && task.version_gate === true) ?? null
    if (existing) return { task: existing, created: false }
    const progress = deriveVersionProgress(version, state.tasks)
    if (!progress.all_tickets_delivered) {
      throw new TeamError('VERSION_GATE_NOT_READY', `version ${version.id} still has undelivered tickets; the release gate cannot be created yet`)
    }
    const steps = version.policy?.gate_steps ?? config.iteration.release.gate_steps
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new TeamError('VERSION_GATE_INVALID', `version ${version.id} has no release-gate workflow`)
    }
    for (const roleId of steps) {
      const role = config.roles[roleId]
      if (!role?.assignable) throw new TeamError('VERSION_GATE_INVALID', `release-gate role ${roleId} is not assignable in the current team`)
    }
    const gateRepoId = this._releaseRepoId(config)
    if (!gateRepoId) throw new TeamError('VERSION_GATE_INVALID', `version ${version.id} has no enabled release repository`)
    const taskId = `T${String(state.nextTaskNumber).padStart(4, '0')}`
    state.nextTaskNumber += 1
    const label = version.label || version.id
    const task = {
      id: taskId,
      revision: 1,
      title: `发版验收 · ${label} ${version.title}`.slice(0, 300),
      objective: `完成版本 ${version.id}「${version.title}」的发版级验收。\n版本目标：${version.objective}\n发版标准：${version.release_criteria}`.slice(0, 12000),
      acceptance: version.release_criteria,
      context: `这是版本 ${version.id} 的发版门禁任务（gate_steps: ${steps.join(' -> ')}）。只做版本级验收与必要的修复准备；不扩大范围。`,
      priority: 'high',
      write_scopes: [],
      exclusive_scopes: [],
      depends_on: [],
      model_overrides: {},
      budget: null,
      memory_filter: [],
      steps: [...steps],
      currentIndex: 0,
      status: 'pending',
      active: null,
      results: {},
      failures: 0,
      failureStats: { consecutive: 0, total: 0 },
      prework: [],
      feedback: [],
      decisions: [],
      history: [],
      gate: null,
      createdAt: now,
      updatedAt: now,
      createdBy: 'pm',
      deliveredAt: null,
      deliveryPath: null,
      version_id: version.id,
      version_gate: true,
      repo_id: gateRepoId,
      reporter_role: 'pm',
      reporter_employee_uid: null,
      assignee_role: steps[0],
      assignee_employee_uid: null,
      step_assignees: steps.map(() => null),
      co_assignee_roles: [],
      type: config.ticket_types.some(type => type.key === 'task') ? 'task' : (config.ticket_types[0]?.key ?? 'task'),
      severity: null,
      labels: [],
      parent_id: null,
      relations: [],
      resolution: null,
      closed_by: null,
      closed_gate: null,
    }
    state.tasks.push(task)
    return { task, created: true }
  }

  _activeVersionGateRoleUse(roleId, versions) {
    return versions
      .filter(version => ['active', 'verifying', 'release_ready'].includes(version.status)
        && ((version.policy?.gate_steps ?? []).includes(roleId) || (version.policy?.review_roles ?? []).includes(roleId)))
      .map(version => version.id)
  }

  _versionPendingTaskAllowed(task, state, iteration, versions) {
    if (!task.version_id) return false
    if (iteration.state === 'paused') return false
    const version = versions.find(item => item.id === task.version_id)
    if (!version || !['active', 'verifying'].includes(version.status)) return false
    if (task.version_gate) return deriveVersionProgress(version, state.tasks).all_tickets_delivered
    return true
  }

  async _assertVersionTaskClaimableUnsafe(config, state, task) {
    if (!task.version_id) {
      throw new TeamError('TICKET_NOT_VERSIONED', `ticket ${task.id} is not linked to any version; attach it to a planned version and activate that version before claiming work`)
    }
    const iteration = await this._readIterationStateUnsafe(config)
    const versions = await this._listVersionsUnsafe()
    const version = versions.find(item => item.id === task.version_id)
    if (!version) throw new TeamError('VERSION_NOT_FOUND', `task ${task.id} belongs to missing version ${task.version_id}`)
    if (iteration.state === 'paused' && task.status === 'pending') {
      throw new TeamError('ITERATION_PAUSED', 'autonomy is paused; version-linked pending tasks cannot be claimed until the user resumes it')
    }
    if (!['active', 'verifying'].includes(version.status)) {
      throw new TeamError('VERSION_NOT_ACTIVE', `version ${version.id} is ${version.status}; its tasks cannot be claimed`)
    }
    if (task.version_gate) {
      const progress = deriveVersionProgress(version, state.tasks)
      if (!progress.all_tickets_delivered) {
        throw new TeamError('VERSION_GATE_NOT_READY', `release gate ${task.id} cannot run until every ticket of ${version.id} is delivered`)
      }
    }
  }

  async _reconcileIterationUnsafe(config, state, { now = Date.now() } = {}) {
    const nowNumber = Number.isFinite(now) ? now : Date.now()
    const nowText = new Date(nowNumber).toISOString()
    const iteration = await this._readIterationStateUnsafe(config)
    const versions = await this._listVersionsUnsafe()
    let tasksChanged = false
    let iterationChanged = false
    const versionsChanged = new Set()
    const events = []
    const touchVersion = (version) => {
      version.revision += 1
      version.updated_at = nowText
      versionsChanged.add(version.id)
    }
    const currentVersions = versions.filter(version => ['active', 'verifying', 'release_ready'].includes(version.status))
    const active = currentVersions[0] ?? null
    let repairError = null
    if (currentVersions.length > 1) {
      repairError = new TeamError('VERSION_INVARIANT', `more than one active version exists: ${currentVersions.map(version => version.id).join(', ')}`)
    }
    if (!repairError && active) {
      try {
        let versionChanged = false
        if (active.status === 'active' || active.status === 'verifying') {
          let progress = deriveVersionProgress(active, state.tasks)
          if (progress.tickets_missing > 0 || progress.tickets_total === 0) {
            throw new TeamError('VERSION_TICKET_MISSING', `version ${active.id} has missing or unattached tickets; repair the version plan before continuing`)
          }
          if (progress.all_tickets_delivered && !progress.gate_task_id) {
            const gate = this._createVersionGateTaskUnsafe(config, state, active, nowText)
            if (gate.created) {
              tasksChanged = true
              events.push({ event: 'version_gate_created', versionId: active.id, taskId: gate.task.id })
            }
            if (!active.gate_requested_at) {
              active.gate_requested_at = nowText
              versionChanged = true
            }
          }
          progress = deriveVersionProgress(active, state.tasks)
          if (active.status === 'active' && progress.all_tickets_delivered && progress.gate_task_id) {
            active.status = 'verifying'
            active.gate_requested_at = active.gate_requested_at ?? nowText
            versionChanged = true
          }
          if (active.status === 'verifying' && progress.gate_delivered) {
            active.status = 'release_ready'
            versionChanged = true
            events.push({ event: 'version_release_ready', versionId: active.id })
          }
        } else if (active.status === 'release_ready') {
          const progress = deriveVersionProgress(active, state.tasks)
          if (!progress.gate_delivered) {
            if (progress.tickets_missing > 0 || progress.tickets_total === 0) {
              throw new TeamError('VERSION_TICKET_MISSING', `version ${active.id} has missing or unattached tickets; repair the version plan before continuing`)
            }
            if (progress.all_tickets_delivered) {
              if (!progress.gate_task_id) {
                const gate = this._createVersionGateTaskUnsafe(config, state, active, nowText)
                if (gate.created) tasksChanged = true
              }
              active.status = 'verifying'
            } else {
              active.status = 'active'
            }
            versionChanged = true
          }
        }
        if (versionChanged) touchVersion(active)
      } catch (error) {
        repairError = error
      }
    }
    if (repairError) {
      iteration.state = 'paused'
      iteration.paused_at = nowText
      iteration.pause_reason = 'repair_required'
      iteration.notify_pending = {
        version_id: active?.id ?? null,
        reason: 'repair_required',
        message: repairError instanceof Error ? repairError.message : String(repairError),
      }
      iteration.watchdog = null
      iterationChanged = true
      events.push({ event: 'autonomy_paused', reason: 'repair_required', versionId: active?.id ?? null })
    }
    if (!repairError && iteration.state === 'active' && active && ['active', 'verifying', 'release_ready'].includes(active.status)) {
      const linked = state.tasks.filter(task => task.version_id === active.id)
      let latestProgress = linked.reduce((latest, task) => {
        const at = String(task.updatedAt ?? '')
        return at > latest ? at : latest
      }, '')
      if (active.updated_at && active.updated_at > latestProgress) latestProgress = active.updated_at
      let watchdog = iteration.watchdog && iteration.watchdog.version_id === active.id
        ? { ...iteration.watchdog }
        : newWatchdog(active.id, nowText)
      if (latestProgress && latestProgress > (watchdog.last_progress_at ?? '')) watchdog.last_progress_at = latestProgress
      let waiting = linked.some(task => task.status === 'needs_human')
      if (active.status === 'release_ready') {
        if (active.policy?.release_approval === 'human' && active.release_approval?.state === 'pending') waiting = true
        const earliest = earliestReleaseAt(active, versions)
        if (earliest && Date.parse(earliest) > nowNumber) waiting = true
      }
      if (waiting) {
        if (!watchdog.waiting_since) watchdog.waiting_since = nowText
      } else if (watchdog.waiting_since) {
        watchdog.window_started_at = nowText
        watchdog.last_progress_at = nowText
        watchdog.waiting_since = null
      }
      const policy = active.policy ?? {}
      const stallMinutes = policy.watchdog?.stall_minutes ?? config.iteration.watchdog.stall_minutes
      const timeoutMinutes = policy.watchdog?.version_timeout_minutes ?? config.iteration.watchdog.version_timeout_minutes
      const hasActiveWork = linked.some(task => ['active', 'delivering'].includes(task.status))
      let pauseReason = null
      if (!waiting) {
        const lastProgress = Date.parse(watchdog.last_progress_at ?? nowText)
        const windowStarted = Date.parse(watchdog.window_started_at ?? nowText)
        if (!hasActiveWork && Number.isFinite(lastProgress) && nowNumber - lastProgress >= stallMinutes * 60000) pauseReason = 'stalled'
        else if (Number.isFinite(windowStarted) && nowNumber - windowStarted >= timeoutMinutes * 60000) pauseReason = 'version_timeout'
      }
      if (pauseReason) {
        iteration.state = 'paused'
        iteration.paused_at = nowText
        iteration.pause_reason = pauseReason
        iteration.notify_pending = { version_id: active.id, reason: pauseReason }
        iteration.watchdog = null
        iterationChanged = true
        events.push({ event: 'autonomy_paused', reason: pauseReason, versionId: active.id })
      } else if (JSON.stringify(watchdog) !== JSON.stringify(iteration.watchdog)) {
        iteration.watchdog = watchdog
        iterationChanged = true
      }
    } else if (iteration.watchdog !== null) {
      iteration.watchdog = null
      iterationChanged = true
    }
    if (tasksChanged) await this._saveState(config, state)
    for (const versionId of versionsChanged) {
      const version = versions.find(item => item.id === versionId)
      if (version) await this._writeVersionUnsafe(version)
    }
    if (iterationChanged) await this._writeIterationStateUnsafe(iteration)
    for (const event of events) await this._appendEvent(event)
    const tasks = state.tasks
    const summary = buildIterationSummary({ policy: config.iteration, iteration, versions, tasks, now: nowNumber })
    return { iteration, versions, summary }
  }

  _resolvePolicyForEnableUnsafe(config, args = {}) {
    if (args.preset !== undefined || args.overrides !== undefined) {
      return resolveIterationPolicy({
        currentPolicy: config.iteration,
        roles: config.roles,
        preset: args.preset,
        overrides: args.overrides ?? {},
        fallbackSteps: config.settings.defaultSteps,
      })
    }
    try {
      validateIterationPolicyForRoles(config.iteration, config.roles)
      return { policy: config.iteration, warnings: [] }
    } catch (error) {
      // A project may still carry the default preset from before its team was
      // configured (or a preset whose roles were removed). Re-resolve the
      // preset for the current team instead of blocking enable forever.
      if (ITERATION_PRESET_IDS.includes(config.iteration.preset)) {
        return resolveIterationPolicy({
          roles: config.roles,
          preset: config.iteration.preset,
          fallbackSteps: config.settings.defaultSteps,
        })
      }
      throw error
    }
  }

  async configureIteration(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const resolved = resolveIterationPolicy({
        currentPolicy: config.iteration,
        roles: config.roles,
        preset: args.preset,
        overrides: args.overrides ?? {},
        fallbackSteps: config.settings.defaultSteps,
      })
      config.iteration = resolved.policy
      await this._writeJson(this.configFile, config)
      await this._appendEvent({ event: 'iteration_policy_updated', role: 'pm', preset: resolved.policy.preset })
      return {
        updated: true,
        policy: resolved.policy,
        warnings: resolved.warnings,
        note: 'The new policy applies to versions activated from now on; an already active version keeps its frozen policy snapshot.',
      }
    })
  }

  async autonomyStatus(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const context = await this._reconcileIterationUnsafe(config, state)
      return {
        state: context.iteration.state,
        mode: context.iteration.mode,
        policy: config.iteration,
        iteration: context.summary,
      }
    })
  }

  async autonomyEnable(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      if (!['queue_only', 'goal_autonomous'].includes(args.mode)) {
        throw new TeamError('INVALID_ARGS', 'mode is required and must be queue_only or goal_autonomous')
      }
      const maxVersions = args.max_versions ?? config.iteration.defaults.max_versions_per_grant
      if (!Number.isInteger(maxVersions) || maxVersions < 1 || maxVersions > 50) {
        throw new TeamError('INVALID_ARGS', 'max_versions must be an integer between 1 and 50')
      }
      const resolved = this._resolvePolicyForEnableUnsafe(config, args)
      config.iteration = resolved.policy
      validateIterationPolicyForRoles(config.iteration, config.roles)
      await this._writeJson(this.configFile, config)
      const previous = await this._readIterationStateUnsafe(config)
      const at = nowIso()
      const iteration = normalizeIterationState({
        ...previous,
        state: 'active',
        mode: args.mode,
        granted_at: at,
        granted_by_session_id: typeof args.sessionId === 'string' ? args.sessionId : null,
        max_versions: maxVersions,
        paused_at: null,
        pause_reason: null,
        notify_pending: null,
        watchdog: null,
      }, config.iteration)
      await this._writeIterationStateUnsafe(iteration)
      await this._appendEvent({
        event: 'autonomy_enabled',
        role: 'pm',
        mode: args.mode,
        max_versions: maxVersions,
        preset: config.iteration.preset,
      })
      const context = await this._reconcileIterationUnsafe(config, state)
      return {
        enabled: true,
        state: 'active',
        mode: args.mode,
        max_versions: maxVersions,
        policy: config.iteration,
        warnings: resolved.warnings,
        iteration: context.summary,
        tick_required: true,
      }
    })
  }

  async autonomyPause(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const iteration = await this._readIterationStateUnsafe(config)
      if (iteration.state !== 'active') {
        return {
          paused: iteration.state === 'paused',
          changed: false,
          state: iteration.state,
          note: iteration.state === 'paused' ? 'Autonomy is already paused.' : 'Autonomy is off; nothing to pause.',
        }
      }
      iteration.state = 'paused'
      iteration.paused_at = nowIso()
      iteration.pause_reason = 'user'
      iteration.notify_pending = null
      iteration.watchdog = null
      await this._writeIterationStateUnsafe(iteration)
      await this._appendEvent({ event: 'autonomy_paused', role: 'pm', reason: 'user' })
      const context = await this._reconcileIterationUnsafe(config, state)
      return { paused: true, changed: true, state: 'paused', iteration: context.summary }
    })
  }

  async autonomyResume(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const iteration = await this._readIterationStateUnsafe(config)
      if (iteration.state === 'off') {
        throw new TeamError('ITERATION_NOT_ENABLED', 'autonomy has not been enabled; call superteam_autonomy action="enable" first')
      }
      if (iteration.state === 'active') {
        return { resumed: false, changed: false, state: 'active', note: 'Autonomy is already active.' }
      }
      iteration.state = 'active'
      iteration.paused_at = null
      iteration.pause_reason = null
      iteration.notify_pending = null
      iteration.watchdog = null
      await this._writeIterationStateUnsafe(iteration)
      await this._appendEvent({ event: 'autonomy_resumed', role: 'pm' })
      const context = await this._reconcileIterationUnsafe(config, state)
      return { resumed: true, changed: true, state: 'active', iteration: context.summary }
    })
  }

  async autonomyDisable(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const iteration = await this._readIterationStateUnsafe(config)
      iteration.state = 'off'
      iteration.paused_at = null
      iteration.pause_reason = null
      iteration.notify_pending = null
      iteration.watchdog = null
      await this._writeIterationStateUnsafe(iteration)
      await this._appendEvent({ event: 'autonomy_disabled', role: 'pm' })
      const context = await this._reconcileIterationUnsafe(config, state)
      return { disabled: true, changed: true, state: 'off', iteration: context.summary }
    })
  }

  async autonomyAcknowledge(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const iteration = await this._readIterationStateUnsafe(config)
      if (iteration.notify_pending === null) return { acknowledged: false, changed: false, state: iteration.state }
      iteration.notify_pending = null
      await this._writeIterationStateUnsafe(iteration)
      return { acknowledged: true, changed: true, state: iteration.state }
    })
  }

  async _pauseIterationForRepairUnsafe(config, iteration, versionId, error) {
    if (!iteration || iteration.state !== 'active') return false
    const at = nowIso()
    iteration.state = 'paused'
    iteration.paused_at = at
    iteration.pause_reason = 'repair_required'
    iteration.notify_pending = {
      version_id: versionId ?? null,
      reason: 'repair_required',
      message: error instanceof Error ? error.message : String(error),
    }
    iteration.watchdog = null
    await this._writeIterationStateUnsafe(iteration)
    await this._appendEvent({
      event: 'autonomy_paused',
      role: 'host',
      reason: 'repair_required',
      versionId: versionId ?? null,
      message: error instanceof Error ? error.message : String(error),
    })
    return true
  }

  async autonomyPauseForHost(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const context = await this._reconcileIterationUnsafe(config, state)
      if (context.iteration.state !== 'active') {
        return {
          changed: false,
          state: context.iteration.state,
          pause_reason: context.iteration.pause_reason ?? null,
          iteration: context.summary,
        }
      }
      const current = context.versions.find(version => ['active', 'verifying', 'release_ready'].includes(version.status)) ?? null
      const reason = typeof args.reason === 'string' && args.reason ? args.reason : 'tick_missing'
      const at = nowIso()
      context.iteration.state = 'paused'
      context.iteration.paused_at = at
      context.iteration.pause_reason = reason
      context.iteration.notify_pending = {
        version_id: current?.id ?? null,
        reason,
        ...(typeof args.message === 'string' && args.message ? { message: args.message } : {}),
      }
      context.iteration.watchdog = null
      await this._writeIterationStateUnsafe(context.iteration)
      await this._appendEvent({ event: 'autonomy_paused', role: 'host', reason, versionId: current?.id ?? null, message: args.message ?? null })
      const after = await this._reconcileIterationUnsafe(config, state)
      return {
        changed: true,
        state: 'paused',
        pause_reason: reason,
        notify_pending: context.iteration.notify_pending,
        iteration: after.summary,
      }
    })
  }

  async iterationWatchdogScan(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return { initialized: false, paused: false }
      const { config, state } = await this._initUnsafe()
      const context = await this._reconcileIterationUnsafe(config, state, { now: args.now ?? Date.now() })
      return {
        initialized: true,
        state: context.iteration.state,
        pause_reason: context.iteration.pause_reason ?? null,
        notify_pending: context.iteration.notify_pending ?? null,
        next_action: context.summary.next_action,
      }
    })
  }

  async versionList(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const iteration = await this._readIterationStateUnsafe(config)
      const versions = await this._listVersionsUnsafe()
      const now = Date.now()
      return {
        now: new Date(now).toISOString(),
        iteration: buildIterationSummary({ policy: config.iteration, iteration, versions, tasks: state.tasks, now }),
        versions: versions.map(version => summarizeVersion(version, { versions, tasks: state.tasks, iteration, now })),
      }
    })
  }

  async versionGet(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const versionId = this._assertVersionId(args.version_id)
      const iteration = await this._readIterationStateUnsafe(config)
      const versions = await this._listVersionsUnsafe()
      const version = versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      const now = Date.now()
      return {
        now: new Date(now).toISOString(),
        iteration: buildIterationSummary({ policy: config.iteration, iteration, versions, tasks: state.tasks, now }),
        version: summarizeVersion(version, { versions, tasks: state.tasks, iteration, now }),
      }
    })
  }

  _parseTargetAt(value) {
    if (value === undefined) return undefined
    if (value === null || value === '') return null
    const text = assertString(value, 'target_at', { max: 80 })
    if (!Number.isFinite(Date.parse(text))) throw new TeamError('INVALID_ARGS', 'target_at must be an ISO date/time or null')
    return text
  }

  _parseVersionLabel(value) {
    if (value === null || value === '') return null
    return assertString(value, 'label', { max: 80 })
  }

  async versionCreate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      if (args.origin !== undefined && !['user', 'pm'].includes(args.origin)) {
        throw new TeamError('INVALID_ARGS', 'origin must be user or pm')
      }
      const context = await this._reconcileIterationUnsafe(config, state)
      if (args.label !== undefined && args.label !== null && typeof args.label !== 'string') {
        throw new TeamError('INVALID_ARGS', 'label must be a string')
      }
      const label = args.label === undefined ? null : this._parseVersionLabel(args.label)
      const targetAt = args.target_at === undefined ? null : this._parseTargetAt(args.target_at)
      const title = assertString(args.title, 'title', { max: 300 })
      const objective = assertString(args.objective, 'objective', { max: 12000 })
      const releaseCriteria = assertString(args.release_criteria, 'release_criteria', { max: 12000 })
      const itemOrigin = args.origin === 'pm' ? 'pm' : 'user'
      const maxItemsPerVersion = args.max_items_per_version === undefined
        ? null
        : this._normalizeVersionMaxItems(args.max_items_per_version)
      const ticketIds = args.ticket_ids === undefined
        ? []
        : this._normalizeVersionTicketIdsUnsafe(config, state, args.ticket_ids, {
            maxTickets: maxItemsPerVersion ?? undefined,
          })
      if (itemOrigin === 'pm') {
        if (context.iteration.state !== 'active' || context.iteration.mode !== 'goal_autonomous') {
          throw new TeamError('VERSION_QUEUE_NOT_EMPTY', 'origin="pm" versions can only be proposed while autonomous goal mode is active')
        }
        if (currentVersionOf(context.versions) || context.versions.some(version => version.status === 'planned')) {
          throw new TeamError('VERSION_QUEUE_NOT_EMPTY', 'goal-mode proposals can only be created when there is no active or planned version')
        }
      }
      const at = nowIso()
      const version = {
        schemaVersion: VERSION_SCHEMA_VERSION,
        id: await this._nextVersionIdUnsafe(),
        revision: 1,
        label,
        title,
        objective,
        release_criteria: releaseCriteria,
        origin: itemOrigin,
        status: 'planned',
        target_at: targetAt,
        ticket_ids: ticketIds,
        max_items_per_version: maxItemsPerVersion,
        policy: null,
        release_approval: { state: 'not_required' },
        created_at: at,
        updated_at: at,
        activated_at: null,
        gate_requested_at: null,
        released_at: null,
        cancelled_at: null,
        release: null,
      }
      this._assertVersionTicketsAttachableUnsafe(state, version, ticketIds, context.versions)
      const links = this._applyVersionTicketLinksUnsafe(state, version, ticketIds, at)
      if (ticketIds.length > 0) await this._saveState(config, state)
      await this._writeVersionUnsafe(version)
      await this._appendEvent({ event: 'version_created', role: 'pm', versionId: version.id, origin: version.origin, title: version.title, ticketIds: [...ticketIds] })
      const nextIteration = buildIterationSummary({ policy: config.iteration, iteration: context.iteration, versions: [...context.versions, version], tasks: state.tasks })
      return {
        created: true,
        version_id: version.id,
        revision: version.revision,
        ticket_ids: [...version.ticket_ids],
        attached_ticket_ids: links.attached,
        version: summarizeVersion(version, { versions: [...context.versions, version], tasks: state.tasks, iteration: context.iteration }),
        iteration: nextIteration,
      }
    })
  }

  async versionUpdatePlan(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const context = await this._reconcileIterationUnsafe(config, state)
      const versionId = this._assertVersionId(args.version_id)
      const version = context.versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      this._assertVersionRevision(version, args.expected_revision)
      const wasPlanned = version.status === 'planned'
      const statusBefore = version.status
      if (!wasPlanned && !['active', 'verifying', 'release_ready'].includes(version.status)) {
        throw new TeamError('VERSION_PLAN_LOCKED', `version ${versionId} is ${version.status}; released and cancelled versions cannot change their plan`)
      }
      const next = {}
      if (args.title !== undefined) next.title = assertString(args.title, 'title', { max: 300 })
      if (args.objective !== undefined) next.objective = assertString(args.objective, 'objective', { max: 12000 })
      if (args.release_criteria !== undefined) next.release_criteria = assertString(args.release_criteria, 'release_criteria', { max: 12000 })
      if (args.label !== undefined) next.label = this._parseVersionLabel(args.label)
      if (args.target_at !== undefined) next.target_at = this._parseTargetAt(args.target_at)
      if (args.max_items_per_version !== undefined) {
        next.max_items_per_version = this._normalizeVersionMaxItems(args.max_items_per_version)
      }
      const effectiveLimit = next.max_items_per_version !== undefined
        ? (next.max_items_per_version ?? this._versionItemLimit(config, {
            ...version,
            max_items_per_version: null,
            policy: version.policy ? { ...version.policy, max_items_per_version: null } : null,
          }))
        : this._versionItemLimit(config, version)
      if (next.max_items_per_version !== undefined && version.ticket_ids.length > effectiveLimit) {
        throw new TeamError(
          'VERSION_TOO_LARGE',
          `version ${versionId} already contains ${version.ticket_ids.length} tickets; max_items_per_version cannot be lowered below that`,
        )
      }
      if (args.ticket_ids !== undefined) {
        const ticketIds = this._normalizeVersionTicketIdsUnsafe(config, state, args.ticket_ids, { maxTickets: effectiveLimit })
        if (!wasPlanned && ticketIds.length === 0) {
          throw new TeamError('VERSION_EMPTY', `version ${versionId} is ${version.status}; remove every ticket only by cancelling the version`)
        }
        this._assertVersionTicketsAttachableUnsafe(state, version, ticketIds, context.versions)
        next.ticket_ids = ticketIds
      }
      const fields = Object.keys(next).filter(key => JSON.stringify(version[key]) !== JSON.stringify(next[key]))
      if (fields.length === 0) {
        return { updated: false, version_id: versionId, revision: version.revision, fields: [] }
      }
      const planChanged = fields.some(key => !['target_at', 'max_items_per_version'].includes(key))
      const gate = state.tasks.find(task => task.version_id === version.id && task.version_gate === true) ?? null
      if (!wasPlanned && planChanged && gate?.status === 'active' && gate.active?.kind === 'work') {
        throw new TeamError('VERSION_HAS_ACTIVE_TASKS', `release gate ${gate.id} is running; stop it with superteam_worker_control before changing version ${versionId}'s plan`)
      }
      const at = nowIso()
      let links = { attached: [], detached: [] }
      if (next.ticket_ids !== undefined) {
        links = this._applyVersionTicketLinksUnsafe(state, version, next.ticket_ids, at)
      }
      let retiredGateTaskId = null
      const resetCurrent = !wasPlanned && planChanged && ['verifying', 'release_ready'].includes(statusBefore)
      if (!wasPlanned && planChanged && gate) {
        if (!['delivered', 'cancelled'].includes(gate.status)) {
          gate.status = 'cancelled'
          gate.active = null
          gate.gate = null
          gate.cancelled_at = at
          gate.cancel_reason = `version ${versionId} plan changed: ${fields.join(', ')}`.slice(0, 1000)
          gate.resolution = 'cancelled'
          gate.closed_by = 'version'
          gate.updatedAt = at
          gate.history = Array.isArray(gate.history) ? gate.history : []
          gate.history.push({ at, index: null, role: 'pm', outcome: 'cancelled', summary: `Version ${versionId} plan changed (${fields.join(', ')})` })
        }
        // Detach the retired gate so reconciliation can create a fresh gate for the edited plan.
        gate.version_id = null
        gate.updatedAt = at
        retiredGateTaskId = gate.id
      }
      if (resetCurrent) {
        version.status = 'active'
        version.gate_requested_at = null
        version.release_approval = (version.policy?.release_approval === 'human')
          ? { state: 'not_requested', asked_at: null, approved_at: null }
          : { state: 'not_required' }
      }
      if (links.attached.length > 0 || links.detached.length > 0 || retiredGateTaskId) await this._saveState(config, state)
      Object.assign(version, Object.fromEntries(fields.map(key => [key, next[key]])))
      if (next.max_items_per_version !== undefined && version.policy) {
        version.policy = { ...version.policy, max_items_per_version: effectiveLimit }
      }
      version.revision += 1
      version.updated_at = at
      await this._writeVersionUnsafe(version)
      await this._appendEvent({
        event: 'version_plan_updated',
        role: 'pm',
        versionId,
        fields,
        retiredGateTaskId,
        gateReset: resetCurrent,
      })
      let updatedVersions = context.versions
      let iterationForView = context.iteration
      let iterationSummary = buildIterationSummary({ policy: config.iteration, iteration: context.iteration, versions: updatedVersions, tasks: state.tasks })
      let latestVersion = version
      if (!wasPlanned) {
        const after = await this._reconcileIterationUnsafe(config, state)
        updatedVersions = after.versions
        iterationForView = after.iteration
        iterationSummary = after.summary
        latestVersion = after.versions.find(item => item.id === versionId) ?? version
      }
      return {
        updated: true,
        version_id: versionId,
        revision: latestVersion.revision,
        fields,
        attached_ticket_ids: links.attached,
        detached_ticket_ids: links.detached,
        retired_gate_task_id: retiredGateTaskId,
        version: summarizeVersion(latestVersion, { versions: updatedVersions, tasks: state.tasks, iteration: iterationForView }),
        iteration: iterationSummary,
      }
    })
  }

  async versionActivate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const context = await this._reconcileIterationUnsafe(config, state)
      const versionId = this._assertVersionId(args.version_id)
      const version = context.versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      this._assertVersionRevision(version, args.expected_revision)
      if (version.status !== 'planned') {
        throw new TeamError('VERSION_NOT_PLANNED', `version ${versionId} is ${version.status}; only a planned version can be activated`)
      }
      if (context.iteration.state === 'paused') {
        throw new TeamError('ITERATION_PAUSED', 'autonomy is paused; resume it before activating the next version')
      }
      if (currentVersionOf(context.versions)) {
        throw new TeamError('VERSION_ACTIVE_EXISTS', `version ${currentVersionOf(context.versions).id} is still active; finish or cancel it before activating ${versionId}`)
      }
      if (context.iteration.state === 'active') {
        const started = countVersionsStartedInGrant(context.versions, context.iteration)
        if (started >= context.iteration.max_versions) {
          throw new TeamError('AUTONOMY_BUDGET_EXHAUSTED', `this autonomy grant has already activated ${started}/${context.iteration.max_versions} versions; renew the grant before starting another`)
        }
      }
      try {
        validateIterationPolicyForRoles(config.iteration, config.roles)
        if (!Array.isArray(version.ticket_ids) || version.ticket_ids.length === 0) {
          throw new TeamError('VERSION_EMPTY', 'a version needs at least one ticket before it can be activated')
        }
        this._assertVersionTicketsAttachableUnsafe(state, version, version.ticket_ids, context.versions)
        const links = this._applyVersionTicketLinksUnsafe(state, version, version.ticket_ids)
        if (links.attached.length > 0 || links.detached.length > 0) await this._saveState(config, state)
      } catch (error) {
        await this._pauseIterationForRepairUnsafe(config, context.iteration, versionId, error)
        throw error
      }
      const at = nowIso()
      version.status = 'active'
      version.policy = {
        ...this._iterationPolicySnapshot(config.iteration),
        max_items_per_version: this._versionItemLimit(config, version),
      }
      version.release_approval = version.policy.release_approval === 'human'
        ? { state: 'not_requested', asked_at: null, approved_at: null }
        : { state: 'not_required' }
      version.activated_at = at
      version.updated_at = at
      version.revision += 1
      await this._writeVersionUnsafe(version)
      await this._appendEvent({ event: 'version_activated', role: 'pm', versionId, ticketIds: [...version.ticket_ids] })
      const after = await this._reconcileIterationUnsafe(config, state)
      return {
        activated: true,
        version_id: versionId,
        revision: version.revision,
        ticket_ids: [...version.ticket_ids],
        version: summarizeVersion(version, { versions: after.versions, tasks: state.tasks, iteration: after.iteration }),
        iteration: after.summary,
      }
    })
  }

  async versionRelease(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const context = await this._reconcileIterationUnsafe(config, state)
      const versionId = this._assertVersionId(args.version_id)
      const version = context.versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      this._assertVersionRevision(version, args.expected_revision)
      if (version.status === 'released') {
        throw new TeamError('VERSION_ALREADY_RELEASED', `version ${versionId} was already released`)
      }
      if (version.status !== 'release_ready') {
        throw new TeamError('VERSION_NOT_RELEASE_READY', `version ${versionId} is ${version.status}; finish all tickets, the release gate, and any pending approval before releasing`)
      }
      const progress = deriveVersionProgress(version, state.tasks)
      if (!progress.all_tickets_delivered || !progress.gate_delivered) {
        const error = new TeamError('RELEASE_GATE_REQUIRED', `version ${versionId} has not delivered every ticket and its release gate`)
        await this._pauseIterationForRepairUnsafe(config, context.iteration, versionId, error)
        throw error
      }
      const requiresApproval = version.policy?.release_approval === 'human'
      const approval = version.release_approval ?? { state: requiresApproval ? 'not_requested' : 'not_required' }
      if (requiresApproval) {
        if (!approval.state || approval.state === 'not_requested') {
          version.release_approval = { ...approval, state: 'pending', asked_at: nowIso(), approved_at: null }
          version.revision += 1
          version.updated_at = nowIso()
          await this._writeVersionUnsafe(version)
          await this._appendEvent({ event: 'version_release_requested', role: 'pm', versionId })
          const after = await this._reconcileIterationUnsafe(config, state)
          return {
            released: false,
            approval_required: true,
            version_id: versionId,
            revision: version.revision,
            question: `版本 ${version.id}「${version.title}」已通过发版门禁并通过全部版本项。是否批准将本次授权内的这一版标记为已发版？请明确回复同意或不同意。`,
            release_approval: { ...version.release_approval },
            iteration: after.summary,
          }
        }
        if (approval.state === 'pending') {
          return {
            released: false,
            approval_pending: true,
            version_id: versionId,
            revision: version.revision,
            release_approval: { ...approval },
            note: 'Release approval is already pending. Ask the user once; do not repeat the question on ticks.',
          }
        }
        if (approval.state !== 'approved') {
          throw new TeamError('RELEASE_APPROVAL_REQUIRED', `version ${versionId} requires explicit human approval before release`)
        }
      }
      const earliest = earliestReleaseAt(version, context.versions)
      if (earliest && Date.now() < Date.parse(earliest)) {
        return {
          released: false,
          wait_window: true,
          version_id: versionId,
          revision: version.revision,
          release_window_open_at: earliest,
          note: 'The release window is not open yet; wait for it and retry release later. Do not retry in a loop in the same tick.',
        }
      }
      const report = assertString(args.report, 'report', { max: 30000 })
      const gate = state.tasks.find(task => task.version_id === version.id && task.version_gate === true)
      const gateSteps = gate?.steps?.join(' -> ') ?? (version.policy?.gate_steps ?? []).join(' -> ')
      const at = nowIso()
      const releasePath = `versions/${version.id}/release.md`
      const repoIds = [...new Set(version.ticket_ids
        .flatMap(ticketId => this._taskRepoIds(state.tasks.find(task => task.id === ticketId)))
        .concat(gate?.repo_id ?? this._releaseRepoId(config) ?? DEFAULT_REPO_ID))]
      const repoShas = {}
      try {
        for (const repoId of repoIds) {
          const repoDef = this._resolveRepoId(config, repoId, { allowDisabled: true })
          repoShas[repoId] = await this._git(['rev-parse', 'HEAD'], { cwd: this._repoRoot(repoDef) })
        }
      } catch (error) {
        throw new TeamError('RELEASE_REPO_UNAVAILABLE', `cannot read repository HEAD for version ${versionId} release: ${error instanceof Error ? error.message : String(error)}`)
      }
      const lines = [
        `# ${version.id}${version.label ? ` — ${version.label}` : ''} ${version.title}`,
        '',
        `- Released at: ${at}`,
        `- Gate task: ${gate?.id ?? '（未找到）'} (steps: ${gateSteps})`,
        ...repoIds.map(repoId => `- Repo ${repoId}: ${repoShas[repoId]}`),
        `- Goal: ${config.project.goal || version.objective}`,
        `- Release criteria: ${version.release_criteria}`,
        `- Release window: ${earliest ?? 'immediate'}`,
        '',
        report,
        '',
      ]
      await this._writeFileAtomic(path.join(this.root, releasePath), lines.join('\n'))
      version.status = 'released'
      version.released_at = at
      version.updated_at = at
      version.revision += 1
      version.release = {
        path: releasePath,
        gate_task_id: gate?.id ?? null,
        summary: report.slice(0, 2000),
        repos: repoShas,
      }
      await this._writeVersionUnsafe(version)
      await this._appendEvent({ event: 'version_released', role: 'pm', versionId, releasePath, gateTaskId: gate?.id ?? null, repos: repoShas })
      const after = await this._reconcileIterationUnsafe(config, state)
      return {
        released: true,
        version_id: versionId,
        revision: version.revision,
        release_path: releasePath,
        released_at: at,
        repos: repoShas,
        version: summarizeVersion(version, { versions: after.versions, tasks: state.tasks, iteration: after.iteration }),
        iteration: after.summary,
        note: 'Send one version release report to the user. The plugin-level released state is not push/deploy; external actions still require explicit user approval.',
      }
    })
  }

  async versionApproveRelease(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const context = await this._reconcileIterationUnsafe(config, state)
      const versionId = this._assertVersionId(args.version_id)
      const version = context.versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      this._assertVersionRevision(version, args.expected_revision)
      if (version.status !== 'release_ready') {
        throw new TeamError('VERSION_NOT_RELEASE_READY', `version ${versionId} is ${version.status}; approval can only be recorded for a release_ready version`)
      }
      if (version.policy?.release_approval !== 'human' || version.release_approval?.state !== 'pending') {
        throw new TeamError('RELEASE_APPROVAL_PENDING', `version ${versionId} has no pending human release approval`)
      }
      version.release_approval = { ...version.release_approval, state: 'approved', approved_at: nowIso() }
      version.revision += 1
      version.updated_at = nowIso()
      await this._writeVersionUnsafe(version)
      await this._appendEvent({ event: 'version_release_approved', role: 'pm', versionId })
      const after = await this._reconcileIterationUnsafe(config, state)
      return {
        approved: true,
        version_id: versionId,
        revision: version.revision,
        release_approval: { ...version.release_approval },
        iteration: after.summary,
        note: 'Approval recorded. Call release with the final report when the release window is open.',
      }
    })
  }

  async versionCancel(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const context = await this._reconcileIterationUnsafe(config, state)
      const versionId = this._assertVersionId(args.version_id)
      const version = context.versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      this._assertVersionRevision(version, args.expected_revision)
      if (version.status === 'released') throw new TeamError('VERSION_ALREADY_RELEASED', `version ${versionId} was already released and cannot be cancelled`)
      if (version.status === 'cancelled') return { cancelled: true, changed: false, version_id: versionId, revision: version.revision }
      const reason = args.reason === undefined ? 'cancelled by PM' : assertString(args.reason, 'reason', { max: 1000 })
      const priorCurrent = ['active', 'verifying', 'release_ready'].includes(version.status)
      const linked = state.tasks.filter(task => task.version_id === version.id)
      const activeWork = linked.filter(task => task.version_gate === true && task.status === 'active' && task.active?.kind === 'work')
      if (activeWork.length > 0) {
        throw new TeamError('VERSION_HAS_ACTIVE_TASKS', `version ${versionId} still has active work tasks: ${activeWork.map(task => task.id).join(', ')}; stop them with superteam_worker_control before cancelling the version`)
      }
      const at = nowIso()
      const detached = []
      for (const ticketId of version.ticket_ids) {
        const task = state.tasks.find(item => item.id === ticketId)
        if (!task || task.version_id !== version.id) continue
        task.version_id = null
        task.updatedAt = at
        detached.push(task.id)
      }
      const gate = state.tasks.find(task => task.version_id === version.id && task.version_gate === true) ?? null
      let cancelledGateTaskId = null
      if (gate && !['delivered', 'cancelled'].includes(gate.status)) {
        gate.status = 'cancelled'
        gate.active = null
        gate.gate = null
        gate.cancelled_at = at
        gate.cancel_reason = `version ${versionId} cancelled: ${reason}`.slice(0, 1000)
        gate.resolution = 'cancelled'
        gate.closed_by = 'version'
        gate.updatedAt = at
        gate.history = Array.isArray(gate.history) ? gate.history : []
        gate.history.push({ at, index: null, role: 'pm', outcome: 'cancelled', summary: `Version ${versionId} cancelled: ${reason}` })
        cancelledGateTaskId = gate.id
      }
      if (detached.length > 0 || cancelledGateTaskId) await this._saveState(config, state)
      version.status = 'cancelled'
      version.cancelled_at = at
      version.updated_at = at
      version.revision += 1
      await this._writeVersionUnsafe(version)
      let iteration = context.iteration
      if (iteration.state === 'active' && priorCurrent) {
        iteration.state = 'paused'
        iteration.paused_at = at
        iteration.pause_reason = 'version_cancelled'
        iteration.notify_pending = null
        iteration.watchdog = null
        await this._writeIterationStateUnsafe(iteration)
        await this._appendEvent({ event: 'autonomy_paused', role: 'pm', reason: 'version_cancelled', versionId })
      }
      await this._appendEvent({
        event: 'version_cancelled',
        role: 'pm',
        versionId,
        detachedTicketIds: detached,
        cancelledGateTaskId,
        reason,
      })
      const after = await this._reconcileIterationUnsafe(config, state)
      return {
        cancelled: true,
        changed: true,
        version_id: versionId,
        revision: version.revision,
        detached_ticket_ids: detached,
        cancelled_gate_task_id: cancelledGateTaskId,
        ticket_ids: [...version.ticket_ids],
        iteration: after.summary,
      }
    })
  }

  async versionCleanup(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      if (args.confirm !== true) {
        throw new TeamError('CONFIRMATION_REQUIRED', 'cleaning a version record is irreversible; it requires explicit user confirmation and confirm=true')
      }
      const versionId = this._assertVersionId(args.version_id)
      const versions = await this._listVersionsUnsafe()
      const version = versions.find(item => item.id === versionId)
      if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      this._assertVersionRevision(version, args.expected_revision)
      if (version.status !== 'cancelled') {
        throw new TeamError('VERSION_NOT_CANCELLED', `version ${versionId} is ${version.status}; only a cancelled version record can be cleaned`)
      }
      const reason = args.reason === undefined ? 'cleaned up by PM' : assertString(args.reason, 'reason', { max: 1000 })
      const linked = state.tasks.filter(task => task.version_id === version.id)
      const liveTasks = linked.filter(task => !task.version_gate || !['cancelled', 'delivered'].includes(task.status))
      if (liveTasks.length > 0) {
        throw new TeamError('VERSION_IN_USE', `version ${versionId} is still referenced by tasks ${liveTasks.map(task => task.id).join(', ')}; only terminal release-gate tickets may be detached automatically`)
      }
      const iteration = await this._readIterationStateUnsafe(config)
      const iterationRefs = [iteration?.watchdog?.version_id, iteration?.notify_pending?.version_id].filter(Boolean)
      if (iterationRefs.includes(versionId)) {
        throw new TeamError('VERSION_IN_USE', `version ${versionId} is still referenced by iteration state; finish or clear its watchdog or notice before cleanup`)
      }
      const at = nowIso()
      const detachedGateTaskIds = []
      for (const task of linked) {
        task.version_id = null
        task.updatedAt = at
        detachedGateTaskIds.push(task.id)
      }
      if (detachedGateTaskIds.length > 0) await this._saveState(config, state)
      const cleanedMarkers = Array.isArray(iteration.cleaned_versions) ? iteration.cleaned_versions : []
      if (version.activated_at && !cleanedMarkers.some(item => item?.id === versionId)) {
        iteration.cleaned_versions = [...cleanedMarkers, { id: versionId, activated_at: version.activated_at }]
        await this._writeIterationStateUnsafe(iteration)
      }
      const snapshot = structuredClone(version)
      const cleanedEvent = {
        at,
        event: 'version_cleaned',
        role: 'pm',
        versionId,
        reason,
        ticketIds: [...version.ticket_ids],
        detachedGateTaskIds,
        snapshot,
      }
      const deleted = await this.ledger.cleanupVersion(versionId, cleanedEvent)
      if (!deleted) throw new TeamError('VERSION_NOT_FOUND', `no version ${versionId}`)
      const remaining = versions.filter(item => item.id !== versionId)
      const summary = buildIterationSummary({
        policy: config.iteration,
        iteration,
        versions: remaining,
        tasks: state.tasks,
      })
      return {
        cleaned: true,
        version_id: versionId,
        revision: version.revision,
        ticket_ids: [...version.ticket_ids],
        detached_gate_task_ids: detachedGateTaskIds,
        audit_event: 'version_cleaned',
        iteration: summary,
        note: 'The version record was removed from active listings; its full snapshot is preserved in the append-only version_cleaned audit event.',
      }
    })
  }

  _ticketSummary(task, employees = [], primaryPmUid = null) {
    let currentRole = task.steps[task.currentIndex] ?? null
    if (['ready_delivery', 'delivering'].includes(task.status)) currentRole = 'pm'
    if (['delivered', 'cancelled'].includes(task.status)) currentRole = null
    const employeeByUid = new Map((employees ?? []).map(employee => [employee.uid, employee]))
    const currentEmployeeUid = ['delivered', 'cancelled'].includes(task.status)
      ? null
      : task.status === 'active' || task.status === 'delivering'
        ? task.active?.employeeUid ?? null
        : ['ready_delivery'].includes(task.status)
          ? primaryPmUid
          : task.assignee_employee_uid ?? null
    const currentEmployeeName = currentEmployeeUid
      ? employeeByUid.get(currentEmployeeUid)?.name ?? task.active?.employeeName ?? null
      : null
    return {
      task_id: task.id,
      revision: task.revision,
      title: task.title,
      status: task.status,
      type: task.type ?? 'task',
      severity: task.severity ?? null,
      labels: [...(task.labels ?? [])],
      parent_id: task.parent_id ?? null,
      relations: (task.relations ?? []).map(relation => ({ ...relation })),
      resolution: task.resolution ?? null,
      closed_by: task.closed_by ?? null,
      custom_fields: { ...(task.custom_fields ?? {}) },
      priority: task.priority,
      depends_on: [...(task.depends_on ?? [])],
      write_scopes: [...(task.write_scopes ?? [])],
      exclusive_scopes: [...(task.exclusive_scopes ?? [])],
      failures: task.failures,
      failure_stats: task.failureStats ? { ...task.failureStats } : { consecutive: task.failures, total: task.failures },
      prework_count: (task.prework ?? []).length,
      version_id: task.version_id ?? null,
      version_gate: task.version_gate === true,
      repo_id: task.repo_id ?? DEFAULT_REPO_ID,
      repo_ids: (task.repo_ids?.length ? [...task.repo_ids] : [task.repo_id ?? DEFAULT_REPO_ID]),
      reporter_role: task.reporter_role ?? 'pm',
      reporter_employee_uid: task.reporter_employee_uid ?? null,
      reporter_employee_name: task.reporter_employee_uid ? employeeByUid.get(task.reporter_employee_uid)?.name ?? null : null,
      assignee_role: task.assignee_role ?? task.steps[task.currentIndex] ?? null,
      assignee_employee_uid: task.assignee_employee_uid ?? null,
      assignee_employee_name: task.assignee_employee_uid ? employeeByUid.get(task.assignee_employee_uid)?.name ?? null : null,
      step_assignees: [...(task.step_assignees ?? [])],
      assignee_roles: ticketAssigneeRoles(task),
      co_assignee_roles: [...(task.co_assignee_roles ?? [])],
      current_role: currentRole,
      current_employee_uid: currentEmployeeUid,
      current_employee_name: currentEmployeeName,
      gate_question: task.gate?.question ?? null,
      created_at: task.createdAt ?? null,
      updated_at: task.updatedAt ?? null,
      delivered_at: task.deliveredAt ?? null,
      cancelled_at: task.cancelled_at ?? null,
      cancel_reason: task.cancel_reason ?? null,
    }
  }

  async ticketGet(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      const comments = await this._readTaskCommentsUnsafe(taskId)
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      return {
        ticket: this._ticketSummary(task, employees, this._primaryPmUid(employees, office)),
        comments_count: comments.length,
        project: config.project.name,
      }
    })
  }

  async ticketDetail(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readStateUnsafe()
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      const comments = await this._readTaskCommentsUnsafe(taskId)
      const taskById = new Map(state.tasks.map(item => [item.id, item]))
      const versions = await this._listVersionsUnsafe()
      const ticketFields = await this._readTicketFieldsUnsafe()
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const primaryPmUid = this._primaryPmUid(employees, office)
      const parentTask = task.parent_id ? taskById.get(task.parent_id) : null
      const dependencyDetails = (task.depends_on ?? []).map(id => {
        const target = taskById.get(id)
        return { task_id: id, title: target?.title ?? null, status: target?.status ?? null }
      })
      const relationDetails = (task.relations ?? []).map(relation => {
        const target = taskById.get(relation.task_id)
        return { ...relation, title: target?.title ?? null, status: target?.status ?? null }
      })
      const version = task.version_id ? versions.find(item => item.id === task.version_id) ?? null : null
      const history = (task.history ?? []).slice(-100).map(entry => ({
        at: entry.at ?? null,
        role: entry.role ?? null,
        employee_uid: entry.employee_uid ?? null,
        employee_name: entry.employee_name ?? null,
        outcome: entry.outcome ?? null,
        index: Number.isInteger(entry.index) ? entry.index : null,
        summary: typeof entry.summary === 'string' ? entry.summary.slice(0, 4000) : '',
        evidence: typeof entry.evidence === 'string' ? entry.evidence.slice(0, 4000) : '',
        risks: typeof entry.risks === 'string' ? entry.risks.slice(0, 2000) : '',
        rework_target: entry.rework_target ?? null,
      }))
      return {
        ticket: {
          ...this._ticketSummary(task, employees, primaryPmUid),
          objective: task.objective,
          acceptance: task.acceptance,
          context: task.context ?? '',
          steps: [...task.steps],
          step_assignees: [...(task.step_assignees ?? [])],
          current_index: task.currentIndex,
          created_by: task.createdBy ?? null,
          delivery_path: task.deliveryPath ?? null,
          prework: structuredClone(task.prework ?? []),
          decisions: (task.decisions ?? []).map(item => ({ ...item })),
          gate: task.gate ? { ...task.gate } : null,
          closed_gate: task.closed_gate ? { ...task.closed_gate } : null,
          parent: parentTask ? { task_id: parentTask.id, title: parentTask.title, status: parentTask.status } : null,
          dependency_details: dependencyDetails,
          relation_details: relationDetails,
          version: version ? { id: version.id, label: version.label ?? null, title: version.title, status: version.status } : null,
        },
        comments,
        comments_count: comments.length,
        history,
        ticket_fields: ticketFields,
        ticket_types: structuredClone(config.ticket_types),
        roles: Object.entries(config.roles)
          .filter(([, role]) => role.assignable)
          .map(([role, roleDefinition]) => ({ role, name: roleDefinition.name, assignable: roleDefinition.assignable })),
        employees: employees.map(employee => this._publicEmployee(employee, config, office)),
        primary_pm_uid: primaryPmUid,
        project: config.project.name,
      }
    })
  }

  async ticketList(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const limit = args.limit === undefined ? 50 : args.limit
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        throw new TeamError('INVALID_ARGS', 'limit must be an integer between 1 and 200')
      }
      const offset = args.offset === undefined ? 0 : args.offset
      if (!Number.isInteger(offset) || offset < 0) throw new TeamError('INVALID_ARGS', 'offset must be a non-negative integer')
      const openStatuses = ['pending', 'active', 'ready_delivery', 'delivering', 'needs_human']
      const closedStatuses = ['delivered', 'cancelled']
      let statusFilter = null
      if (args.status === 'open') statusFilter = (task) => openStatuses.includes(task.status)
      else if (args.status === 'closed') statusFilter = (task) => closedStatuses.includes(task.status)
      else if (args.status !== undefined) {
        if (![...openStatuses, ...closedStatuses].includes(args.status)) throw new TeamError('INVALID_ARGS', 'status filter must be open, closed, or a task status')
        statusFilter = (task) => task.status === args.status
      }
      const typeKeys = config.ticket_types.map(type => type.key)
      if (args.type !== undefined && !typeKeys.includes(args.type)) throw new TeamError('INVALID_ARGS', `type filter must be one of ${typeKeys.join(', ')}`)
      const label = args.label === undefined ? null : assertString(args.label, 'label', { max: 40 })
      const parentId = args.parent_id === undefined || args.parent_id === null || args.parent_id === '' ? null : assertString(args.parent_id, 'parent_id', { max: 40 })
      const versionId = args.version_id === undefined || args.version_id === null || args.version_id === '' ? null : this._assertVersionId(args.version_id)
      const repoId = args.repo_id === undefined || args.repo_id === null || args.repo_id === ''
        ? null
        : this._resolveRepoId(config, args.repo_id, { allowDisabled: true }).id
      const assigneeRole = args.assignee_role === undefined || args.assignee_role === null || args.assignee_role === '' ? null : assertString(args.assignee_role, 'assignee_role', { max: 32 })
      const reporterRole = args.reporter_role === undefined || args.reporter_role === null || args.reporter_role === '' ? null : assertString(args.reporter_role, 'reporter_role', { max: 32 })
      const assigneeEmployee = args.assignee_employee_uid === undefined || args.assignee_employee_uid === null || args.assignee_employee_uid === '' ? null : assertString(args.assignee_employee_uid, 'assignee_employee_uid', { max: 32 })
      const reporterEmployee = args.reporter_employee_uid === undefined || args.reporter_employee_uid === null || args.reporter_employee_uid === '' ? null : assertString(args.reporter_employee_uid, 'reporter_employee_uid', { max: 32 })
      if (assigneeRole && !config.roles[assigneeRole]) throw new TeamError('INVALID_ARGS', `assignee_role ${JSON.stringify(assigneeRole)} is not a role in this team`)
      if (reporterRole && !config.roles[reporterRole]) throw new TeamError('INVALID_ARGS', `reporter_role ${JSON.stringify(reporterRole)} is not a role in this team`)
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      const primaryPmUid = this._primaryPmUid(employees, office)
      if (assigneeEmployee && !employees.some(employee => employee.uid === assigneeEmployee)) throw new TeamError('INVALID_ARGS', `assignee_employee_uid ${JSON.stringify(assigneeEmployee)} is not an employee in this team`)
      if (reporterEmployee && !employees.some(employee => employee.uid === reporterEmployee)) throw new TeamError('INVALID_ARGS', `reporter_employee_uid ${JSON.stringify(reporterEmployee)} is not an employee in this team`)
      let tasks = state.tasks.filter(task => {
        if (statusFilter && !statusFilter(task)) return false
        if (args.type !== undefined && (task.type ?? 'task') !== args.type) return false
        if (label && !(task.labels ?? []).includes(label)) return false
        if (parentId && task.parent_id !== parentId) return false
        if (versionId && task.version_id !== versionId) return false
        if (repoId && !this._taskRepoIds(task).includes(repoId)) return false
        if (assigneeRole && !ticketAssigneeRoles(task).includes(assigneeRole)) return false
        if (reporterRole && (task.reporter_role ?? 'pm') !== reporterRole) return false
        if (assigneeEmployee && task.assignee_employee_uid !== assigneeEmployee) return false
        if (reporterEmployee && task.reporter_employee_uid !== reporterEmployee) return false
        return true
      })
      tasks = tasks.sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)))
      return {
        total: tasks.length,
        items: tasks.slice(offset, offset + limit).map(task => this._ticketSummary(task, employees, primaryPmUid)),
        offset,
        limit,
        has_more: offset + limit < tasks.length,
      }
    })
  }

  async ticketComments(args = {}) {
    return this._lock(async () => {
      const { state } = await this._initUnsafe()
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      const limit = args.limit === undefined ? 50 : args.limit
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        throw new TeamError('INVALID_ARGS', 'limit must be an integer between 1 and 200')
      }
      const offset = args.offset === undefined ? 0 : args.offset
      if (!Number.isInteger(offset) || offset < 0) throw new TeamError('INVALID_ARGS', 'offset must be a non-negative integer')
      const comments = await this._readTaskCommentsUnsafe(taskId)
      const employees = await this.ledger.readAllEmployees()
      const office = await this._readOfficeUnsafe()
      return {
        task_id: taskId,
        revision: task.revision,
        ticket: this._ticketSummary(task, employees, this._primaryPmUid(employees, office)),
        comments: comments.slice(offset, offset + limit),
        total: comments.length,
        offset,
        limit,
        has_more: offset + limit < comments.length,
      }
    })
  }

  async ticketComment(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      const content = assertString(args.content, 'content', { max: 8000 })
      const comments = await this._readTaskCommentsUnsafe(taskId)
      const at = nowIso()
      const comment = {
        id: `C${String(comments.length + 1).padStart(4, '0')}`,
        author: 'pm',
        content,
        created_at: at,
      }
      await this._appendTaskCommentUnsafe(taskId, comment)
      await this._appendEvent({ event: 'ticket_commented', taskId, commentId: comment.id, author: comment.author })
      return { task_id: taskId, comment, comments_count: comments.length + 1 }
    })
  }

  async ticketClose(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const resolution = args.resolution
      if (!TICKET_CLOSE_RESOLUTIONS.includes(resolution)) {
        throw new TeamError('TICKET_RESOLUTION_INVALID', `close resolution must be one of ${TICKET_CLOSE_RESOLUTIONS.join(', ')}; completed work is delivered normally`)
      }
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
        throw new TeamError('INVALID_ARGS', 'expected_revision is required for ticket close and must be a positive integer')
      }
      this._assertTaskRevision(task, args.expected_revision)
      if (task.version_gate) {
        throw new TeamError('VERSION_TASK_LOCKED', `task ${taskId} is a release-gate ticket; close or cancel its version instead`)
      }
      if (task.status === 'delivered') throw new TeamError('TASK_ALREADY_DELIVERED', `task ${taskId} was already delivered and is resolved as completed`)
      if (task.status === 'cancelled') throw new TeamError('TICKET_ALREADY_CLOSED', `task ${taskId} is already cancelled/closed`)
      if (['active', 'delivering'].includes(task.status)) throw new TeamError('TASK_BUSY', `task ${taskId} is ${task.status}; finish or stop it before closing the ticket`)
      const closable = task.status === 'pending'
        || (task.status === 'needs_human' && task.gate?.resumeStatus !== 'ready_delivery')
      if (!closable) {
        throw new TeamError('TASK_NOT_CLOSABLE', `task ${taskId} is ${task.status}; deliver completed work or resume it before closing the ticket`)
      }
      const at = nowIso()
      const closedGate = task.gate && typeof task.gate === 'object' ? { ...task.gate } : null
      task.status = 'cancelled'
      task.active = null
      task.gate = null
      task.closed_gate = closedGate
      task.resolution = resolution
      task.closed_by = 'ticket'
      task.cancelled_at = at
      task.cancel_reason = `closed as ${resolution}`
      task.updatedAt = at
      task.history = Array.isArray(task.history) ? task.history : []
      task.history.push({
        at,
        index: null,
        role: 'pm',
        outcome: 'closed',
        summary: `Ticket closed as ${resolution}.${closedGate?.question ? ` Previous question: ${closedGate.question}` : ''}`,
        ...(closedGate ? { gate: closedGate } : {}),
      })
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'ticket_closed',
        taskId,
        resolution,
        role: 'pm',
        ...(closedGate?.question ? { previousQuestion: closedGate.question } : {}),
      })
      return {
        closed: true,
        task_id: taskId,
        revision: task.revision,
        status: task.status,
        resolution,
        closed_by: task.closed_by,
        closed_at: at,
      }
    })
  }

  async ticketReopen(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (!Number.isInteger(args.expected_revision) || args.expected_revision < 1) {
        throw new TeamError('INVALID_ARGS', 'expected_revision is required for ticket reopen and must be a positive integer')
      }
      this._assertTaskRevision(task, args.expected_revision)
      if (task.version_gate || task.status !== 'cancelled' || task.closed_by !== 'ticket') {
        throw new TeamError('TASK_NOT_REOPENABLE', `task ${taskId} was not closed as a ticket and cannot be reopened here`)
      }
      const at = nowIso()
      const restoredGate = task.closed_gate && typeof task.closed_gate === 'object' ? { ...task.closed_gate } : null
      task.status = restoredGate ? 'needs_human' : 'pending'
      task.assignee_role = task.steps[task.currentIndex] ?? task.assignee_role ?? null
      task.active = null
      task.gate = restoredGate
      task.closed_gate = null
      this._resetFailureBudget(task)
      task.resolution = null
      task.closed_by = null
      task.cancelled_at = null
      task.cancel_reason = null
      task.updatedAt = at
      task.history = Array.isArray(task.history) ? task.history : []
      task.history.push({
        at,
        index: null,
        role: 'pm',
        outcome: 'reopened',
        summary: restoredGate ? 'Ticket reopened; previous human question restored.' : 'Ticket reopened.',
      })
      await this._saveState(config, state)
      await this._appendEvent({ event: 'ticket_reopened', taskId, role: 'pm' })
      return {
        reopened: true,
        task_id: taskId,
        revision: task.revision,
        status: task.status,
        current_role: task.status === 'needs_human' ? null : task.steps[task.currentIndex],
        ...(restoredGate?.question ? { gate_question: restoredGate.question } : {}),
      }
    })
  }

  async _resolveTeamToolCallerUnsafe(config, state, office, args) {
    const employees = await this.ledger.readAllEmployees()
    const chats = await this.ledger.readAllEmployeeChats()
    const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : null
    const claimToken = typeof args.claim_token === 'string' && args.claim_token.trim() ? args.claim_token.trim() : null
    const sessionChat = sessionId ? chats.find(chat => chat.sessionId === sessionId) : null
    let employee = null
    let kind = null
    let taskId = null
    if (claimToken) {
      const task = state.tasks.find(item => item.active?.kind === 'work' && item.active?.token === claimToken) ?? null
      if (!task) throw new TeamError('TOOL_CALLER_UNKNOWN', 'claim_token does not match an active work claim')
      if (sessionChat && sessionChat.uid !== task.active.employeeUid) {
        throw new TeamError('TOOL_CALLER_MISMATCH', 'claim_token and the direct-chat binding belong to different employees')
      }
      employee = employees.find(item => item.uid === task.active.employeeUid) ?? null
      kind = 'task-worker'
      taskId = task.id
    } else if (sessionId && office.pmSessionId && sessionId === office.pmSessionId) {
      employee = employees.find(item => item.uid === this._primaryPmUid(employees, office)) ?? null
      kind = 'pm'
    } else if (sessionChat) {
      employee = employees.find(item => item.uid === sessionChat.uid) ?? null
      kind = 'direct-chat'
    }
    if (!employee) {
      throw new TeamError('TOOL_CALLER_UNKNOWN', 'team tools require the primary PM session, a bound employee direct chat, or a task worker claim_token. If you are a PM-dispatched task worker, pass claim_token equal to the Task token shown at the top and bottom of your work packet on every superteam_mailbox, superteam_tools and superteam_documents call; omitting it is an identity error, not a repository-permission error.')
    }
    if (!employee.enabled) throw new TeamError('EMPLOYEE_DISABLED', `employee ${employee.uid} ${employee.name} is disabled`)
    return { employee, kind, taskId, sessionId }
  }

  async _toolSourceFromArgsUnsafe(args) {
    const hasInline = typeof args.source === 'string'
    const entryPath = typeof args.entry_path === 'string' && args.entry_path.trim() ? args.entry_path.trim() : null
    if (hasInline && entryPath) throw new TeamError('INVALID_ARGS', 'provide either source or entry_path, not both')
    let text = null
    if (hasInline) {
      text = args.source
    } else if (entryPath) {
      const resolved = path.resolve(this.root, entryPath)
      const relative = path.relative(this.root, resolved)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new TeamError('TOOL_SOURCE_INVALID', 'entry_path must be a file inside the project workspace')
      }
      const stat = await fs.stat(resolved).catch(() => null)
      if (!stat || !stat.isFile()) throw new TeamError('TOOL_SOURCE_INVALID', `entry_path ${entryPath} is not a readable file`)
      if (stat.size > MAX_TOOL_SOURCE_BYTES) {
        throw new TeamError('TOOL_SOURCE_INVALID', `entry_path is ${stat.size} bytes; keep the script under ${MAX_TOOL_SOURCE_BYTES}`)
      }
      text = await fs.readFile(resolved, 'utf8')
    } else {
      throw new TeamError('TOOL_SOURCE_INVALID', 'source or entry_path is required for a script tool')
    }
    return normalizeToolSource(String(text).replace(/^\uFEFF/, ''))
  }

  async _resolveToolStepsUnsafe(steps) {
    const byTool = new Map()
    for (const tool of await this.ledger.listToolVersions()) {
      const list = byTool.get(tool.tool_id) ?? []
      list.push(tool)
      byTool.set(tool.tool_id, list)
    }
    const resolved = []
    let risk = 'read'
    let depth = 1
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index]
      const versions = byTool.get(step.tool_id) ?? []
      if (versions.length === 0) throw new TeamError('TOOL_NOT_FOUND', `pipeline step ${index + 1} references unknown tool ${step.tool_id}`)
      const active = versions.find(tool => tool.status === 'published' || tool.status === 'disabled') ?? null
      if (!active) throw new TeamError('TOOL_NOT_PUBLISHED', `pipeline step ${index + 1} references unpublished tool ${step.tool_id}`)
      if (active.status === 'disabled') throw new TeamError('TOOL_DISABLED', `pipeline step ${index + 1} references disabled tool ${step.tool_id}`)
      const nextDepth = Math.max(depth, (active.depth ?? 1) + 1)
      if (nextDepth > MAX_TOOL_DEPTH) {
        throw new TeamError('TOOL_DEPTH_EXCEEDED', `pipeline nesting would reach ${nextDepth} levels; the maximum is ${MAX_TOOL_DEPTH}`)
      }
      depth = nextDepth
      if (active.risk === 'write') risk = 'write'
      resolved.push({ tool_id: active.tool_id, version: active.version, input: step.input ?? {} })
    }
    return { steps: resolved, risk, depth }
  }

  _buildToolDraftRow({ metadata, source = null, resolved = null, version, createdAt, proposedByUid, proposedByName, updatedAt }) {
    const base = {
      tool_id: metadata.tool_id,
      version,
      kind: metadata.kind,
      name: metadata.name,
      description: metadata.description,
      input_schema: JSON.stringify(metadata.input_schema),
      status: 'draft',
      proposed_by_uid: proposedByUid,
      proposed_by_name: proposedByName,
      created_at: createdAt,
      updated_at: updatedAt,
    }
    if (metadata.kind === 'script') {
      return {
        ...base,
        risk: metadata.risk,
        timeout_ms: metadata.timeout_ms,
        source,
        source_sha256: sha256Text(source),
        steps: '[]',
        depth: 1,
      }
    }
    return {
      ...base,
      risk: resolved.risk,
      timeout_ms: null,
      source: null,
      source_sha256: null,
      steps: JSON.stringify(resolved.steps),
      depth: resolved.depth,
    }
  }

  async listTeamTools(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const all = await this.ledger.listToolVersions()
      const grants = await this.ledger.readToolGrants()
      const grantedIds = new Set(grants.filter(item => item.employee_uid === caller.employee.uid).map(item => item.tool_id))
      const byTool = new Map()
      for (const tool of all) {
        const list = byTool.get(tool.tool_id) ?? []
        list.push(tool)
        byTool.set(tool.tool_id, list)
      }
      const available = []
      for (const [toolId, versions] of byTool) {
        if (!grantedIds.has(toolId)) continue
        const active = versions.find(item => item.status === 'published') ?? null
        if (!active) continue
        available.push({
          tool_id: active.tool_id,
          version: active.version,
          kind: active.kind,
          name: active.name,
          description: active.description.length > 240 ? `${active.description.slice(0, 237)}...` : active.description,
          risk: active.risk,
          ...(active.kind === 'pipeline' ? { steps: active.steps.map(step => step.tool_id), depth: active.depth } : {}),
        })
      }
      return {
        caller: { employee_uid: caller.employee.uid, employee_name: caller.employee.name, caller_kind: caller.kind },
        tools: available,
        hint: available.length > 0
          ? 'Tools include kind=script and kind=pipeline (ordered compositions that may call scripts or other pipelines). Before implementing repeatable or deterministic work yourself, use a matching granted tool: action="describe" for full input schema and contract, then action="call" with JSON input; include the returned run_id (and for pipelines, step tool run_ids) in your evidence. If you choose not to use a matching tool, explain why. Use action="propose" to submit a script or pipeline draft for user review.'
          : 'No published tools are granted to this employee yet. The user grants tools in the Superteam panel. action="propose" can still submit a script or pipeline draft for review.',
      }
    })
  }

  async describeTeamTool(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const toolId = assertString(args.tool_id, 'tool_id', { max: 48 })
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
      if (versions.length === 0) throw new TeamError('TOOL_NOT_FOUND', `no team tool ${toolId}`)
      const latest = versions.find(item => item.status === 'published' || item.status === 'disabled')
      if (!latest) throw new TeamError('TOOL_NOT_PUBLISHED', `tool ${toolId} has no published version`)
      const granted = (await this.ledger.readToolGrants(toolId)).some(item => item.employee_uid === caller.employee.uid)
      if (!granted) throw new TeamError('TOOL_NOT_GRANTED', `employee ${caller.employee.uid} is not granted tool ${toolId}`)
      if (latest.status === 'disabled') throw new TeamError('TOOL_DISABLED', `tool ${toolId} is disabled`)
      const base = {
        tool_id: latest.tool_id,
        version: latest.version,
        kind: latest.kind,
        name: latest.name,
        description: latest.description,
        risk: latest.risk,
        input_schema: latest.input_schema,
      }
      if (latest.kind === 'pipeline') {
        return {
          ...base,
          steps: latest.steps.map((step, index) => ({
            index,
            tool_id: step.tool_id,
            tool_version: step.version,
            input_template: step.input,
          })),
          depth: latest.depth,
          contract: {
            execution: 'Steps run in order. If any step fails, the tool stops and reports the failing step and its run id. A step may call a script or another pipeline.',
            mapping: 'Step input strings may use {{input.field}}, {{steps.0.summary}}, {{steps.0.data.field}} or {{steps.0.artifacts.0}}. A whole-string placeholder keeps the referenced value type; embedded placeholders render strings/JSON.',
            result: 'Returns a bounded summary, last-step data (or truncated excerpt), artifacts, tool run_id and per-step tool run_ids.',
          },
        }
      }
      return {
        ...base,
        timeout_ms: latest.timeout_ms,
        contract: {
          runtime: 'Single-file Node ESM script; Node built-ins only.',
          stdin: 'One JSON object: {"input": <validated input object>, "context": {"project_root": "...", "employee_uid": "...", "tool_id": "..."}}',
          stdout: 'One JSON object: {"summary": "short text", "data": <optional JSON>, "artifacts": ["optional strings"]}',
          limits: `timeout ${latest.timeout_ms} ms; stdout must stay under 65536 bytes; return a concise summary and put large output in artifacts.`,
        },
      }
    })
  }

  async proposeTeamTool(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const metadata = normalizeToolMetadata(args)
      const source = metadata.kind === 'script' ? await this._toolSourceFromArgsUnsafe(args) : null
      const resolved = metadata.kind === 'pipeline' ? await this._resolveToolStepsUnsafe(metadata.steps) : null
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === metadata.tool_id)
      const draft = versions.find(item => item.status === 'draft') ?? null
      const now = nowIso()
      if (draft && caller.kind !== 'pm' && draft.proposed_by_uid !== caller.employee.uid) {
        throw new TeamError('TOOL_DRAFT_NOT_OWNED', `tool draft ${metadata.tool_id} v${draft.version} belongs to another employee`)
      }
      const nextVersion = draft ? draft.version : Math.max(0, ...versions.map(item => item.version)) + 1
      const row = this._buildToolDraftRow({
        metadata,
        source,
        resolved,
        version: nextVersion,
        createdAt: draft?.created_at ?? now,
        proposedByUid: draft?.proposed_by_uid ?? caller.employee.uid,
        proposedByName: draft?.proposed_by_name ?? caller.employee.name,
        updatedAt: now,
      })
      await this.ledger.saveToolVersion(row)
      await this._appendEvent({
        event: draft ? 'tool_draft_updated' : 'tool_draft_proposed',
        role: 'pm',
        employeeUid: caller.employee.uid,
        toolId: row.tool_id,
        version: row.version,
        kind: row.kind,
      })
      return {
        action: 'propose',
        tool_id: row.tool_id,
        version: row.version,
        kind: row.kind,
        status: 'draft',
        name: row.name,
        risk: row.risk,
        ...(row.kind === 'pipeline' ? { steps: resolved.steps.map(step => step.tool_id), depth: resolved.depth } : {}),
        proposed_by_uid: row.proposed_by_uid,
        proposed_by_name: row.proposed_by_name,
        note: 'Tool draft saved for user review. It cannot be called until the user publishes it and grants access in the Superteam panel.',
      }
    })
  }

  async _executeScriptToolVersion({ caller, tool, input, depth, startedAt, startedMs, inputSummary }) {
    const baseRun = {
      tool_id: tool.tool_id,
      version: tool.version,
      kind: 'script',
      employee_uid: caller.employee.uid,
      employee_name: caller.employee.name,
      session_id: caller.sessionId,
      task_id: caller.taskId,
      caller_kind: depth > 1 ? 'pipeline' : caller.kind,
      input_keys: JSON.stringify(inputSummary.keys),
      input_sha256: inputSummary.sha256,
    }
    let execution
    try {
      execution = await runToolScript({
        root: this.root,
        source: tool.source,
        input,
        context: { project_root: this.root, employee_uid: caller.employee.uid, tool_id: tool.tool_id },
        timeoutMs: tool.timeout_ms,
      })
    } catch (error) {
      const message = errorText(error)
      const run = await this.ledger.appendToolRun({
        ...baseRun,
        status: 'failed',
        summary: null,
        output: null,
        artifacts: '[]',
        steps: '[]',
        error: message,
        started_at: startedAt,
        finished_at: nowIso(),
        duration_ms: Date.now() - startedMs,
      })
      return { status: 'failed', kind: 'script', errorCode: 'TOOL_EXECUTOR_FAILED', error: message, run }
    }
    let status = 'succeeded'
    let errorCode = null
    let errorMessage = null
    let summary = null
    let data = null
    let artifacts = []
    if (execution.timedOut) {
      status = 'timeout'
      errorCode = 'TOOL_TIMEOUT'
      errorMessage = `tool execution timed out after ${tool.timeout_ms} ms`
    } else if (execution.outputTooLarge) {
      status = 'failed'
      errorCode = 'TOOL_OUTPUT_INVALID'
      errorMessage = 'tool stdout exceeded 65536 bytes; return a concise summary and write large output to artifacts'
    } else if (execution.exitCode !== 0) {
      status = 'failed'
      errorCode = 'TOOL_EXECUTION_FAILED'
      const detail = (execution.stderr || execution.stdout || '').trim().slice(0, 1600)
      errorMessage = `tool exited with code ${execution.exitCode}${execution.signal ? ` (${execution.signal})` : ''}${detail ? `: ${detail}` : ''}`
    } else {
      try {
        const parsed = parseToolOutput(execution.stdout)
        summary = parsed.summary
        data = parsed.data
        artifacts = parsed.artifacts
      } catch (error) {
        status = 'failed'
        errorCode = error?.code ?? 'TOOL_OUTPUT_INVALID'
        errorMessage = errorText(error)
      }
    }
    const run = await this.ledger.appendToolRun({
      ...baseRun,
      status,
      summary,
      output: execution.stdout ? execution.stdout.slice(0, 65536) : null,
      artifacts: JSON.stringify(artifacts),
      steps: '[]',
      error: errorMessage,
      started_at: startedAt,
      finished_at: nowIso(),
      duration_ms: Date.now() - startedMs,
    })
    if (status !== 'succeeded') return { status, kind: 'script', errorCode, error: errorMessage, run }
    return { status: 'succeeded', kind: 'script', run, summary, data, artifacts, duration_ms: run.duration_ms }
  }

  async _executePipelineToolVersion({ caller, tool, input, depth, startedAt, startedMs, inputSummary }) {
    const executed = []
    const compactSteps = []
    let failure = null
    for (let index = 0; index < tool.steps.length; index += 1) {
      const step = tool.steps[index]
      let stepInput
      try {
        const context = {
          input,
          steps: executed.map((item) => ({
            index: item.index,
            tool_id: item.tool_id,
            tool_version: item.tool_version,
            run_id: item.run_id,
            summary: item.summary,
            data: item.data,
            artifacts: item.artifacts,
          })),
        }
        stepInput = resolvePipelineTemplate(step.input, context)
      } catch (error) {
        failure = { index, tool_id: step.tool_id, tool_version: step.version, kind: null, run_id: null, status: 'failed', summary: null, duration_ms: null, errorCode: error?.code ?? 'PIPELINE_MAPPING_INVALID', error: errorText(error) }
        compactSteps.push({ ...failure })
        break
      }
      const child = await this._executeToolVersionSafe({
        caller,
        toolId: step.tool_id,
        toolVersion: step.version,
        input: stepInput,
        depth: depth + 1,
      })
      const compact = {
        index,
        tool_id: step.tool_id,
        tool_version: step.version,
        kind: child.kind ?? null,
        run_id: child.run?.id ?? null,
        status: child.status,
        summary: child.summary ?? null,
        duration_ms: child.run?.duration_ms ?? null,
        error: child.error ?? null,
      }
      compactSteps.push(compact)
      if (child.status !== 'succeeded') {
        failure = { ...compact, errorCode: child.errorCode ?? 'TOOL_EXECUTION_FAILED' }
        break
      }
      executed.push({
        index,
        tool_id: step.tool_id,
        tool_version: step.version,
        run_id: compact.run_id,
        summary: child.summary,
        data: child.data,
        artifacts: child.artifacts ?? [],
      })
    }
    const last = executed[executed.length - 1] ?? null
    const artifacts = [...new Set(executed.flatMap(item => item.artifacts ?? []))]
    const status = failure ? (failure.status === 'timeout' ? 'timeout' : 'failed') : 'succeeded'
    const summary = failure ? null : (last?.summary ?? 'Pipeline completed')
    const run = await this.ledger.appendToolRun({
      tool_id: tool.tool_id,
      version: tool.version,
      kind: 'pipeline',
      employee_uid: caller.employee.uid,
      employee_name: caller.employee.name,
      session_id: caller.sessionId,
      task_id: caller.taskId,
      caller_kind: depth > 1 ? 'pipeline' : caller.kind,
      status,
      input_keys: JSON.stringify(inputSummary.keys),
      input_sha256: inputSummary.sha256,
      summary,
      output: null,
      artifacts: JSON.stringify(artifacts),
      steps: JSON.stringify(compactSteps),
      error: failure ? `${failure.errorCode}: ${failure.error}`.slice(0, 2000) : null,
      started_at: startedAt,
      finished_at: nowIso(),
      duration_ms: Date.now() - startedMs,
    })
    if (failure) {
      return { status, kind: 'pipeline', errorCode: failure.errorCode ?? 'TOOL_EXECUTION_FAILED', error: failure.error, run, steps: compactSteps }
    }
    return { status: 'succeeded', kind: 'pipeline', run, summary, data: last?.data ?? null, artifacts, steps: compactSteps, duration_ms: run.duration_ms }
  }

  async _executeToolVersionSafe({ caller, toolId, toolVersion, input, depth }) {
    const startedAt = nowIso()
    const startedMs = Date.now()
    const inputSummary = summarizeToolInput(input)
    if (depth > MAX_TOOL_DEPTH) {
      return { status: 'failed', kind: null, errorCode: 'TOOL_DEPTH_EXCEEDED', error: `tool nesting exceeds ${MAX_TOOL_DEPTH} levels`, run: null }
    }
    const tool = await this.ledger.getToolVersion(toolId, toolVersion)
    if (!tool) return { status: 'failed', kind: null, errorCode: 'TOOL_NOT_FOUND', error: `tool ${toolId} v${toolVersion} not found`, run: null }
    const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
    const latest = versions.find(item => item.status === 'published' || item.status === 'disabled') ?? null
    if (!latest) return { status: 'failed', kind: tool.kind, errorCode: 'TOOL_NOT_PUBLISHED', error: `tool ${toolId} has no published version`, run: null }
    if (latest.status === 'disabled') return { status: 'failed', kind: tool.kind, errorCode: 'TOOL_DISABLED', error: `tool ${toolId} is disabled`, run: null }
    let validInput
    try {
      validInput = validateToolInput(tool.input_schema, input)
    } catch (error) {
      return { status: 'failed', kind: tool.kind, errorCode: error?.code ?? 'TOOL_INPUT_INVALID', error: errorText(error), run: null }
    }
    if (tool.kind === 'pipeline') {
      return this._executePipelineToolVersion({ caller, tool, input: validInput, depth, startedAt, startedMs, inputSummary })
    }
    return this._executeScriptToolVersion({ caller, tool, input: validInput, depth, startedAt, startedMs, inputSummary })
  }

  async invokeTeamTool(args = {}) {
    const startedAt = nowIso()
    const startedMs = Date.now()
    let audit = null
    let plan
    try {
      plan = await this._lock(async () => {
        const { config, state } = await this._initUnsafe()
        const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
        const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
        const toolId = assertString(args.tool_id, 'tool_id', { max: 48 })
        const rawInput = args.input === undefined ? {} : args.input
        const inputSummary = summarizeToolInput(rawInput)
        audit = { caller, toolId, inputSummary, version: null, kind: null }
        const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
        if (versions.length === 0) throw new TeamError('TOOL_NOT_FOUND', `no team tool ${toolId}`)
        const active = versions.find(item => item.status === 'published' || item.status === 'disabled')
        if (!active) throw new TeamError('TOOL_NOT_PUBLISHED', `tool ${toolId} has no published version`)
        audit.kind = active.kind
        if (active.status === 'disabled') throw new TeamError('TOOL_DISABLED', `tool ${toolId} is disabled`)
        const granted = (await this.ledger.readToolGrants(toolId)).some(item => item.employee_uid === caller.employee.uid)
        if (!granted) throw new TeamError('TOOL_NOT_GRANTED', `employee ${caller.employee.uid} is not granted tool ${toolId}`)
        const input = validateToolInput(active.input_schema, rawInput)
        audit.version = active.version
        return { caller, tool: active, input, inputSummary }
      })
    } catch (error) {
      if (audit) {
        try {
          await this.ledger.appendToolRun({
            tool_id: audit.toolId,
            version: audit.version,
            kind: audit.kind,
            employee_uid: audit.caller.employee.uid,
            employee_name: audit.caller.employee.name,
            session_id: audit.caller.sessionId,
            task_id: audit.caller.taskId,
            caller_kind: audit.caller.kind,
            status: 'denied',
            input_keys: JSON.stringify(audit.inputSummary.keys),
            input_sha256: audit.inputSummary.sha256,
            summary: null,
            output: null,
            artifacts: '[]',
            steps: '[]',
            error: errorText(error),
            started_at: startedAt,
            finished_at: nowIso(),
            duration_ms: Date.now() - startedMs,
          })
        } catch {
          // Denial audit is best effort; never mask the permission error.
        }
      }
      throw error
    }
    const { caller, tool, input, inputSummary } = plan
    const result = await this._executeToolVersionSafe({
      caller,
      toolId: tool.tool_id,
      toolVersion: tool.version,
      input,
      depth: 1,
    })
    if (result.status !== 'succeeded') {
      let run = result.run
      if (!run) {
        run = await this.ledger.appendToolRun({
          tool_id: tool.tool_id,
          version: tool.version,
          kind: tool.kind,
          employee_uid: caller.employee.uid,
          employee_name: caller.employee.name,
          session_id: caller.sessionId,
          task_id: caller.taskId,
          caller_kind: caller.kind,
          status: result.status === 'timeout' ? 'timeout' : 'failed',
          input_keys: JSON.stringify(inputSummary.keys),
          input_sha256: inputSummary.sha256,
          summary: null,
          output: null,
          artifacts: '[]',
          steps: '[]',
          error: `${result.errorCode}: ${result.error}`.slice(0, 2000),
          started_at: startedAt,
          finished_at: nowIso(),
          duration_ms: Date.now() - startedMs,
        })
      }
      throw new TeamError(result.errorCode ?? 'TOOL_EXECUTION_FAILED', `tool ${tool.tool_id} v${tool.version} ${result.status} (run #${run.id}): ${result.error}`)
    }
    const bounded = boundToolData(result.data)
    return {
      status: 'succeeded',
      run_id: result.run.id,
      tool_id: tool.tool_id,
      version: tool.version,
      kind: result.kind,
      summary: result.summary,
      ...bounded,
      artifacts: result.artifacts ?? [],
      ...(result.kind === 'pipeline' ? { steps: result.steps } : {}),
      duration_ms: result.run.duration_ms,
      employee_uid: caller.employee.uid,
    }
  }

  async _toolLibrarySnapshotUnsafe(config, office) {
    const employees = await this.ledger.readAllEmployees()
    const all = await this.ledger.listToolVersions()
    const grants = await this.ledger.readToolGrants()
    const runs = await this.ledger.readToolRuns(50)
    const byTool = new Map()
    for (const tool of all) {
      const list = byTool.get(tool.tool_id) ?? []
      list.push(tool)
      byTool.set(tool.tool_id, list)
    }
    const tools = []
    const drafts = []
    for (const [toolId, versions] of byTool) {
      const latest = versions.find(item => item.status === 'published' || item.status === 'disabled') ?? null
      const draft = versions.find(item => item.status === 'draft') ?? null
      const grantRows = grants.filter(item => item.tool_id === toolId)
      if (latest) {
        tools.push({
          ...latest,
          granted_employee_uids: grantRows.map(item => item.employee_uid),
          grants: grantRows.map(item => ({ employee_uid: item.employee_uid, granted_at: item.granted_at })),
        })
      }
      if (draft) {
        drafts.push({
          ...draft,
          has_published: Boolean(latest),
          published_version: latest?.version ?? null,
          published_status: latest?.status ?? null,
        })
      }
    }
    tools.sort((left, right) => left.name.localeCompare(right.name))
    drafts.sort((left, right) => left.tool_id.localeCompare(right.tool_id))
    const availableForSteps = tools
      .filter(tool => tool.status === 'published' && tool.kind === 'script')
      .map(tool => ({ tool_id: tool.tool_id, version: tool.version, kind: tool.kind, name: tool.name, description: tool.description, risk: tool.risk, timeout_ms: tool.timeout_ms, input_schema: tool.input_schema }))
    const availablePipelines = tools
      .filter(tool => tool.status === 'published' && tool.kind === 'pipeline')
      .map(tool => ({ tool_id: tool.tool_id, version: tool.version, kind: tool.kind, name: tool.name, description: tool.description, risk: tool.risk, depth: tool.depth, steps: tool.steps.map(step => step.tool_id), input_schema: tool.input_schema }))
    return {
      tools,
      drafts,
      runs: runs.map(run => ({
        id: run.id,
        tool_id: run.tool_id,
        version: run.version,
        kind: run.kind,
        employee_uid: run.employee_uid,
        employee_name: run.employee_name,
        task_id: run.task_id,
        caller_kind: run.caller_kind,
        status: run.status,
        summary: run.summary,
        output_preview: run.output ? run.output.slice(0, 2000) : null,
        artifacts: run.artifacts,
        steps: run.steps,
        error: run.error ? run.error.slice(0, 800) : null,
        started_at: run.started_at,
        finished_at: run.finished_at,
        duration_ms: run.duration_ms,
      })),
      employees: employees.map(employee => ({
        uid: employee.uid,
        name: employee.name,
        enabled: employee.enabled,
        roles: [...employee.roles],
        role_names: this._employeeRoleNames(employee, config),
        is_primary_pm: employee.uid === this._primaryPmUid(employees, office),
      })),
      available_for_steps: availableForSteps,
      available_pipelines: availablePipelines,
      primary_pm_uid: this._primaryPmUid(employees, office),
    }
  }

  async getToolLibraryView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      return this._toolLibrarySnapshotUnsafe(config, office)
    })
  }

  async getTabCounts() {
    return this.ledger.countTabItems()
  }

  async getMailboxView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const employees = await this.ledger.readAllEmployees()
      const mail = await this.ledger.readAllEmployeeMail()
      const employeesByUid = new Map(employees.map(employee => [employee.uid, employee]))
      const summaries = new Map(employees.map(employee => [employee.uid, {
        employee_uid: employee.uid,
        employee_name: employee.name,
        enabled: employee.enabled,
        total: 0,
        unread: 0,
        read: 0,
        pending_ack: 0,
        acked: 0,
      }]))
      const totals = { total: mail.length, unread: 0, read: 0, pending_ack: 0, acked: 0 }
      for (const item of mail) {
        const row = summaries.get(item.uid)
        if (row) {
          row.total += 1
          if (item.readAt) row.read += 1
          else row.unread += 1
          if (item.requiresAck && !item.ackedAt) row.pending_ack += 1
          if (item.ackedAt) row.acked += 1
        }
        if (item.readAt) totals.read += 1
        else totals.unread += 1
        if (item.requiresAck && !item.ackedAt) totals.pending_ack += 1
        if (item.ackedAt) totals.acked += 1
      }
      return {
        employees: [...summaries.values()],
        totals,
        mail: mail.map(item => ({
          ...this._publicEmployeeMail(item),
          employee_uid: item.uid,
          employee_name: employeesByUid.get(item.uid)?.name ?? item.uid,
        })),
      }
    })
  }

  async listToolLibrary(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      return this._toolLibrarySnapshotUnsafe(config, office)
    })
  }

  async saveToolDraft(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const owner = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!owner?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to edit tool drafts')
      const metadata = normalizeToolMetadata(args)
      const source = metadata.kind === 'script' ? await this._toolSourceFromArgsUnsafe(args) : null
      const resolved = metadata.kind === 'pipeline' ? await this._resolveToolStepsUnsafe(metadata.steps) : null
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === metadata.tool_id)
      const draft = versions.find(item => item.status === 'draft') ?? null
      const now = nowIso()
      const nextVersion = draft ? draft.version : Math.max(0, ...versions.map(item => item.version)) + 1
      const row = this._buildToolDraftRow({
        metadata,
        source,
        resolved,
        version: nextVersion,
        createdAt: draft?.created_at ?? now,
        proposedByUid: draft?.proposed_by_uid ?? owner.uid,
        proposedByName: draft?.proposed_by_name ?? owner.name,
        updatedAt: now,
      })
      await this.ledger.saveToolVersion(row)
      await this._appendEvent({
        event: draft ? 'tool_draft_updated' : 'tool_draft_created_by_user',
        role: 'pm',
        employeeUid: owner.uid,
        toolId: row.tool_id,
        version: row.version,
        kind: row.kind,
      })
      return { action: 'save_tool_draft', tool_id: row.tool_id, version: row.version, kind: row.kind, status: 'draft' }
    })
  }

  async publishToolDraft(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const owner = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!owner?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to publish tools')
      const toolId = assertString(args.tool_id, 'tool_id', { max: 48 })
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
      const draft = versions.find(item => item.status === 'draft') ?? null
      if (!draft) throw new TeamError('TOOL_DRAFT_NOT_FOUND', `tool ${toolId} has no draft to publish`)
      const metadata = normalizeToolMetadata(draft)
      const source = metadata.kind === 'script' ? normalizeToolSource(draft.source) : null
      const resolved = metadata.kind === 'pipeline' ? await this._resolveToolStepsUnsafe(metadata.steps) : null
      const at = nowIso()
      await this.ledger.saveToolVersion(this._buildToolDraftRow({
        metadata,
        source,
        resolved,
        version: draft.version,
        createdAt: draft.created_at ?? at,
        proposedByUid: draft.proposed_by_uid,
        proposedByName: draft.proposed_by_name,
        updatedAt: at,
      }))
      const changed = await this.ledger.publishToolVersion({
        toolId,
        version: draft.version,
        at,
        publishedByUid: owner.uid,
        publishedByName: owner.name,
      })
      if (!changed) throw new TeamError('TOOL_DRAFT_NOT_FOUND', `tool ${toolId} draft v${draft.version} could not be published`)
      await this._appendEvent({
        event: 'tool_published',
        role: 'pm',
        employeeUid: owner.uid,
        toolId,
        version: draft.version,
        kind: metadata.kind,
      })
      const publishedTool = await this.ledger.getToolVersion(toolId, draft.version)
      const currentGrants = (await this.ledger.readToolGrants(toolId)).map(item => item.employee_uid)
      if (publishedTool && currentGrants.length > 0) {
        await this._notifyToolMailUnsafe(publishedTool, currentGrants, 'tool_updated')
      }
      return { action: 'publish_tool', tool_id: toolId, version: draft.version, kind: metadata.kind, risk: resolved?.risk ?? metadata.risk, published_at: at, published_by_uid: owner.uid, published_by_name: owner.name }
    })
  }

  async setToolEnabled(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      const toolId = assertString(args.tool_id, 'tool_id', { max: 48 })
      if (typeof args.enabled !== 'boolean') throw new TeamError('INVALID_ARGS', 'enabled must be true or false')
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
      const latest = versions.find(item => item.status === 'published' || item.status === 'disabled') ?? null
      if (!latest) throw new TeamError('TOOL_NOT_PUBLISHED', `tool ${toolId} has no published version`)
      const nextStatus = args.enabled ? 'published' : 'disabled'
      if (latest.status === nextStatus) return { action: 'set_tool_enabled', tool_id: toolId, version: latest.version, kind: latest.kind, status: nextStatus }
      await this.ledger.setToolVersionStatus({ toolId, version: latest.version, status: nextStatus, at: nowIso() })
      await this._appendEvent({
        event: args.enabled ? 'tool_enabled' : 'tool_disabled',
        role: 'pm',
        employeeUid: actor?.uid ?? null,
        toolId,
        version: latest.version,
        kind: latest.kind,
      })
      return { action: 'set_tool_enabled', tool_id: toolId, version: latest.version, kind: latest.kind, status: nextStatus }
    })
  }

  async deleteToolDraft(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const toolId = assertString(args.tool_id, 'tool_id', { max: 48 })
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
      const draft = versions.find(item => item.status === 'draft') ?? null
      if (!draft) throw new TeamError('TOOL_DRAFT_NOT_FOUND', `tool ${toolId} has no draft`)
      await this.ledger.deleteToolDraft(toolId, draft.version)
      await this._appendEvent({
        event: 'tool_draft_deleted',
        role: 'pm',
        employeeUid: this._primaryPmUid(employees, office),
        toolId,
        version: draft.version,
        kind: draft.kind,
      })
      return { action: 'delete_tool_draft', tool_id: toolId, version: draft.version, kind: draft.kind }
    })
  }

  async setToolGrants(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      const toolId = assertString(args.tool_id, 'tool_id', { max: 48 })
      if (!Array.isArray(args.employee_uids)) throw new TeamError('INVALID_ARGS', 'employee_uids must be an array')
      const employeeUids = [...new Set(args.employee_uids.map(item => assertString(item, 'employee_uids[]', { max: 32 })))]
      const versions = (await this.ledger.listToolVersions()).filter(item => item.tool_id === toolId)
      if (!versions.some(item => item.status === 'published' || item.status === 'disabled')) {
        throw new TeamError('TOOL_NOT_PUBLISHED', `tool ${toolId} must be published before grants can be set`)
      }
      for (const uid of employeeUids) {
        if (!employees.some(employee => employee.uid === uid)) throw new TeamError('EMPLOYEE_NOT_FOUND', `no employee ${uid}`)
      }
      const at = nowIso()
      const previousUids = new Set((await this.ledger.readToolGrants(toolId)).map(item => item.employee_uid))
      const grants = await this.ledger.replaceToolGrants(toolId, employeeUids.map(uid => ({
        employee_uid: uid,
        granted_by_uid: actor?.uid ?? null,
        granted_by_name: actor?.name ?? null,
        granted_at: at,
      })))
      const latestTool = versions.find(item => item.status === 'published' || item.status === 'disabled') ?? null
      if (latestTool) {
        const added = employeeUids.filter(uid => !previousUids.has(uid))
        const removed = [...previousUids].filter(uid => !employeeUids.includes(uid))
        if (added.length > 0) await this._notifyToolMailUnsafe(latestTool, added, 'tool_granted')
        if (removed.length > 0) await this._notifyToolMailUnsafe(latestTool, removed, 'tool_revoked')
      }
      await this._appendEvent({
        event: 'tool_grants_updated',
        role: 'pm',
        employeeUid: actor?.uid ?? null,
        toolId,
        employeeUids,
      })
      return { action: 'set_tool_grants', tool_id: toolId, employee_uids: grants.map(item => item.employee_uid) }
    })
  }

  async _addEmployeeMailUnsafe(uid, mail) {
    return this.ledger.addEmployeeMail(uid, {
      ...mail,
      id: mail.id ?? randomUUID(),
      createdAt: mail.createdAt ?? nowIso(),
    })
  }

  async _notifyEmployeeJoinedUnsafe(employee, config, office, employees = []) {
    const allEmployees = employees.some(item => item.uid === employee.uid) ? employees : [...employees, employee]
    const primaryUid = this._primaryPmUid(allEmployees, office)
    const primary = allEmployees.find(item => item.uid === primaryUid) ?? null
    const roleNames = this._employeeRoleNames(employee, config)
    const primaryText = primary
      ? `${primary.name}（${primary.uid}${primary.uid === employee.uid ? '，你自己' : ''}）`
      : '尚未指定'
    const summary = [
      `你已加入「${config.project.name}」项目，员工 UID ${employee.uid}，姓名 ${employee.name}，岗位：${roleNames.join('、') || '未配置'}。主 PM：${primaryText}。`,
      '先调用 superteam_employee_chat(action="read") 读取你的职责、初始记忆和近期记录。',
      '需要资源时：当前已授权工具用 superteam_tools(action="list") 查看；自己的文档用 superteam_documents(action="list")，共享给你的文档用 superteam_documents(action="list", scope="shared") 查看。',
      '后续工具授权、文档共享和用户留言都会进入统一信箱；未授权的工具和他人的私有文档不会出现，需要时联系主 PM 或文档所有者。',
      '长期记忆只通过员工工具读写，不要在项目里新建或修改记忆文件或记忆目录；需要长期保存、分类或分享的内容写入 superteam_documents 的文档。',
    ].join('')
    return this._addEmployeeMailUnsafe(employee.uid, {
      source: 'system',
      type: 'employee_joined',
      resourceType: 'employee',
      resourceId: employee.uid,
      resourceVersion: null,
      title: `入职：${employee.name}（${employee.uid}）`,
      summary,
      payload: {
        employee_uid: employee.uid,
        name: employee.name,
        roles: [...employee.roles],
        primary_pm_uid: primaryUid ?? null,
      },
      wakePolicy: 'digest',
      requiresAck: true,
      dedupeKey: `employee_joined:${employee.uid}`,
      readAt: null,
      ackedAt: null,
    })
  }

  async _notifyToolMailUnsafe(tool, employeeUids, type) {
    for (const uid of employeeUids) {
      if (!uid) continue
      const kindText = tool.kind === 'pipeline'
        ? `kind=pipeline；步骤：${tool.steps.map(step => step.tool_id).join(' → ')}`
        : 'kind=script'
      const title = type === 'tool_granted'
        ? `新工具已授权：${tool.name}`
        : type === 'tool_revoked'
          ? `工具授权已撤销：${tool.name}`
          : `工具已更新：${tool.name} v${tool.version}`
      const summary = type === 'tool_granted'
        ? `你获得了工具「${tool.name}」（${kindText}；risk=${tool.risk}；v${tool.version}）。需要时用 superteam_tools(action="describe", tool_id="${tool.tool_id}") 查看说明；判断有用再记入记忆，不需要可直接 ack 忽略。`
        : type === 'tool_revoked'
          ? `你对工具「${tool.name}」（${tool.tool_id}）的授权已撤销，不能再调用。`
          : `工具「${tool.name}」发布了新版本 v${tool.version}（${kindText}；risk=${tool.risk}）。已有流水线步骤仍固定其发布时引用的旧版本；如需使用新版本请用 superteam_tools(action="describe", tool_id="${tool.tool_id}") 查看。`
      await this._addEmployeeMailUnsafe(uid, {
        source: 'system',
        type,
        resourceType: 'tool',
        resourceId: tool.tool_id,
        resourceVersion: String(tool.version),
        title,
        summary,
        payload: {
          kind: tool.kind,
          version: tool.version,
          risk: tool.risk,
          ...(tool.kind === 'pipeline' ? { steps: tool.steps.map(step => step.tool_id) } : {}),
        },
        wakePolicy: 'digest',
        requiresAck: type !== 'tool_updated',
        dedupeKey: type === 'tool_updated' ? `tool_updated:${tool.tool_id}:v${tool.version}:${uid}` : null,
        readAt: null,
        ackedAt: null,
      })
    }
  }

  async _pendingMailLinesForEmployeeUnsafe(uid) {
    const mail = await this.ledger.readEmployeeMail(uid)
    return mail
      .filter(employeeMailNeedsAttention)
      .slice(0, 8)
      .map(item => `- [${item.type}] ${item.title ?? item.type}: ${item.summary.slice(0, 180)} (mail_id=${item.id}; wake_policy=${item.wakePolicy}; requires_ack=${item.requiresAck ? 'yes' : 'no'})`)
  }

  async stageMemoryCandidate(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const employees = await this.ledger.readAllEmployees()
      const employeeUid = assertString(args.employee_uid, 'employee_uid', { max: 32 })
      const employee = this._employee(config, employees, employeeUid)
      const taskId = assertString(args.task_id, 'task_id')
      const memoryNote = assertString(args.memory_note, 'memory_note', { max: MAX_MEMORY_NOTE_CHARS })
      if (NO_VALUE_RE.test(memoryNote)) return { staged: false, reason: 'none' }
      const role = args.role ? assertString(args.role, 'role', { max: 64 }) : null
      const stepIndex = Number.isInteger(args.step_index) ? args.step_index : null
      const workerSessionId = args.worker_session_id
        ? assertString(args.worker_session_id, 'worker_session_id', { max: 200 })
        : null
      const reason = args.reason ? assertString(args.reason, 'reason', { max: 1000 }) : null
      const dedupeKey = `memory_candidate:${taskId}:${workerSessionId ?? 'unknown'}`
      const existing = (await this.ledger.readEmployeeMail(employee.uid))
        .find(item => item.dedupeKey === dedupeKey) ?? null
      const stepText = stepIndex === null ? '' : `，第 ${stepIndex + 1} 步`
      const preview = memoryNote.length > 400 ? `${memoryNote.slice(0, 400)}…` : memoryNote
      const stored = await this._addEmployeeMailUnsafe(employee.uid, {
        source: 'system',
        type: 'memory_candidate',
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: null,
        title: `中断前的记忆候选：${taskId}${role ? `（${role}${stepText}）` : ''}`,
        summary: [
          `任务 ${taskId} 的 worker 在正常收尾前被中断${reason ? `（${reason}）` : ''}，它最后留下的 MEMORY 行是：`,
          preview,
          '这不是已保存的记忆。请用 superteam_mailbox(action="read", mail_id=...) 查看完整候选，自己判断是否值得长期记住：认可就在 ack 时把确认后的精简教训（≤1000 字符）填进 memory_note；不认可就直接 ack，不写记忆。',
        ].join('\n'),
        payload: {
          employee_uid: employee.uid,
          task_id: taskId,
          role,
          step_index: stepIndex,
          worker_session_id: workerSessionId,
          memory_note: memoryNote,
          reason,
        },
        wakePolicy: 'digest',
        requiresAck: true,
        dedupeKey,
        readAt: null,
        ackedAt: null,
      })
      if (!existing) {
        await this._appendEvent({
          event: 'memory_candidate_staged',
          taskId,
          role,
          employeeUid: employee.uid,
          stepIndex,
          workerSessionId,
        })
      }
      return {
        staged: !existing,
        mail_id: stored.id,
        dedupe_key: dedupeKey,
        employee_uid: employee.uid,
      }
    })
  }

  async mailboxList(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const mail = await this.ledger.readEmployeeMail(caller.employee.uid)
      const unread = mail.filter(item => !item.readAt)
      return {
        caller: { employee_uid: caller.employee.uid, employee_name: caller.employee.name, caller_kind: caller.kind },
        unread_count: unread.length,
        requires_ack_count: mail.filter(item => item.requiresAck && !item.ackedAt).length,
        mail: mail.slice(-50).reverse().map(item => this._publicEmployeeMail(item)),
        hint: 'Use action="read" for one mail, then action="ack" after processing it. Add memory_note to ack only when you judge the information is worth remembering; a memory_candidate mail holds an interrupted worker\'s MEMORY line and is discarded if you ack without memory_note.',
      }
    })
  }

  async mailboxRead(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const mailId = assertString(args.mail_id, 'mail_id', { max: 200 })
      const mail = (await this.ledger.readEmployeeMail(caller.employee.uid)).find(item => item.id === mailId)
      if (!mail) throw new TeamError('MAIL_NOT_FOUND', `no mail ${mailId} for employee ${caller.employee.uid}`)
      const updated = await this.ledger.markEmployeeMailRead(caller.employee.uid, mailId, nowIso())
      return { mail: this._publicEmployeeMail(updated), employee_uid: caller.employee.uid }
    })
  }

  async mailboxAck(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const mailId = assertString(args.mail_id, 'mail_id', { max: 200 })
      const mail = (await this.ledger.readEmployeeMail(caller.employee.uid)).find(item => item.id === mailId)
      if (!mail) throw new TeamError('MAIL_NOT_FOUND', `no mail ${mailId} for employee ${caller.employee.uid}`)
      let memoryNote = null
      if (args.memory_note !== undefined && args.memory_note !== null && args.memory_note !== '') {
        memoryNote = assertString(args.memory_note, 'memory_note', { max: 1000 })
        const taskId = mail.resourceType === 'task' ? mail.resourceId : (caller.taskId ?? null)
        await this._appendEmployeeMemory(caller.employee.uid, memoryNote, taskId)
      }
      const updated = await this.ledger.markEmployeeMailAcked(caller.employee.uid, mailId, nowIso())
      return {
        acked: true,
        mail_id: mailId,
        employee_uid: caller.employee.uid,
        remembered: Boolean(memoryNote),
        read_at: updated?.readAt ?? null,
        acked_at: updated?.ackedAt ?? null,
      }
    })
  }

  async mailbox(args = {}) {
    const action = args.action
    if (action === 'list') return this.mailboxList(args)
    if (action === 'read') return this.mailboxRead(args)
    if (action === 'ack') return this.mailboxAck(args)
    throw new TeamError('INVALID_ARGS', 'action must be list, read, or ack')
  }

  _publicDocumentFolder(folder, foldersById) {
    const path = documentFolderPath(foldersById, folder.id)
    return {
      id: folder.id,
      owner_uid: folder.ownerUid,
      parent_folder_id: folder.parentFolderId ?? '',
      name: folder.name,
      depth: path.length,
      folder_path: path,
      folder_path_text: path.map(item => item.name).join(' / '),
      created_at: folder.createdAt ?? null,
      updated_at: folder.updatedAt ?? null,
    }
  }

  _publicDocumentView(document, { foldersById, employeesByUid, sharesByDocument = null, includeContent = false, canEdit = false }) {
    const path = documentFolderPath(foldersById, document.folderId)
    const owner = employeesByUid.get(document.ownerUid)
    const excerptSource = document.excerpt ?? (document.content ? Array.from(document.content).slice(0, 300).join('') : '')
    const view = {
      id: document.id,
      owner_uid: document.ownerUid,
      owner_name: owner?.name ?? document.ownerUid,
      folder_id: document.folderId ?? '',
      folder_path: path,
      folder_path_text: path.map(item => item.name).join(' / '),
      title: document.title,
      version: document.version ?? 1,
      content_chars: document.contentChars ?? (document.content ? Array.from(document.content).length : 0),
      excerpt: compactString(excerptSource).slice(0, 240),
      shared_with: (sharesByDocument?.get(document.id) ?? []).map(share => ({
        employee_uid: share.employeeUid,
        employee_name: employeesByUid.get(share.employeeUid)?.name ?? share.employeeUid,
        shared_at: share.sharedAt ?? null,
      })),
      can_edit: Boolean(canEdit),
      created_at: document.createdAt ?? null,
      updated_at: document.updatedAt ?? null,
    }
    if (document.sharedAt) {
      view.shared_at = document.sharedAt
      view.shared_by_uid = document.sharedByUid ?? null
    }
    if (includeContent) view.content = document.content ?? ''
    return view
  }

  async _documentAccessUnsafe(actorUid, documentId, { allowAnyOwner = false } = {}) {
    const document = await this.ledger.readDocument(documentId)
    if (!document) throw new TeamError('DOCUMENT_NOT_FOUND', `no document ${documentId}`)
    const shares = await this.ledger.readDocumentShares({ documentId })
    const isOwner = document.ownerUid === actorUid
    const isShared = shares.some(share => share.employeeUid === actorUid)
    if (!allowAnyOwner && !isOwner && !isShared) {
      throw new TeamError('DOCUMENT_NOT_FOUND', `no document ${documentId} is available to this employee`)
    }
    return { document, shares, isOwner, isShared }
  }

  _documentShareRecipients(ownerUid, employeeUids, employeesByUid) {
    const uids = [...new Set(assertStringArray(employeeUids, 'employee_uids', {
      required: true,
      maxItems: MAX_DOCUMENT_SHARE_RECIPIENTS,
    }))]
    if (uids.includes(ownerUid)) {
      throw new TeamError('INVALID_ARGS', 'a document cannot be shared with its owner')
    }
    for (const uid of uids) {
      if (!employeesByUid.has(uid)) throw new TeamError('EMPLOYEE_NOT_FOUND', `no employee ${uid}`)
    }
    return uids
  }

  async _notifyDocumentMailUnsafe(document, employeeUids, type, { employeesByUid, foldersById, sharedAt = null } = {}) {
    const ownerName = employeesByUid.get(document.ownerUid)?.name ?? document.ownerUid
    const folderPath = documentFolderPath(foldersById ?? new Map(), document.folderId).map(item => item.name).join(' / ')
    const locationText = folderPath || '根目录'
    const shared = type === 'doc_shared'
    const title = `${shared ? '文档已共享' : '文档已更新'}：${document.title}`
    const summary = shared
      ? `你获得了文档「${document.title}」（所有者：${ownerName}；v${document.version}；位置：${locationText}）。正文不放进邮件；需要时用 superteam_documents(action="read", document_id="${document.id}") 查看。`
      : `共享文档「${document.title}」（所有者：${ownerName}；位置：${locationText}）发布了新版本 v${document.version}。需要时用 superteam_documents(action="read", document_id="${document.id}") 查看更新。`
    for (const uid of employeeUids) {
      if (!uid || uid === document.ownerUid) continue
      await this._addEmployeeMailUnsafe(uid, {
        source: 'system',
        type,
        resourceType: 'document',
        resourceId: document.id,
        resourceVersion: String(document.version),
        title,
        summary,
        payload: {
          document_id: document.id,
          owner_uid: document.ownerUid,
          owner_name: ownerName,
          version: document.version,
          folder_path_text: folderPath,
          ...(sharedAt ? { shared_at: sharedAt } : {}),
        },
        wakePolicy: 'digest',
        requiresAck: false,
        dedupeKey: type === 'doc_updated' ? `doc_updated:${document.id}:v${document.version}:${uid}` : null,
        readAt: null,
        ackedAt: null,
      })
    }
  }

  async _runDocumentActionUnsafe({ actorUid, action, args = {}, employees, allowOwnerOverride = false, ownerUid = null }) {
    const employeesByUid = new Map(employees.map(employee => [employee.uid, employee]))
    const explicitOwner = typeof ownerUid === 'string' && ownerUid.trim() ? ownerUid.trim() : null
    if (explicitOwner && !employeesByUid.has(explicitOwner)) {
      throw new TeamError('EMPLOYEE_NOT_FOUND', `no employee ${explicitOwner}`)
    }
    const targetOwnerUid = allowOwnerOverride ? (explicitOwner ?? actorUid) : actorUid

    if (action === 'list') {
      const scope = args.scope === undefined || args.scope === null || args.scope === '' ? 'own' : args.scope
      if (!['own', 'shared'].includes(scope)) throw new TeamError('INVALID_ARGS', 'scope must be own or shared')
      if (scope === 'shared') {
        const documents = await this.ledger.readSharedDocumentSummaries(actorUid)
        const folders = await this.ledger.readDocumentFolders()
        const foldersById = new Map(folders.map(folder => [folder.id, folder]))
        return {
          scope,
          employee_uid: actorUid,
          documents: documents.map(document => this._publicDocumentView(document, {
            foldersById,
            employeesByUid,
            canEdit: false,
          })),
        }
      }
      const folderId = normalizeOptionalFolderId(args.folder_id)
      const folders = await this.ledger.readDocumentFolders(actorUid)
      const foldersById = new Map(folders.map(folder => [folder.id, folder]))
      if (folderId && !foldersById.has(folderId)) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      }
      const documents = await this.ledger.readDocumentSummaries({ ownerUid: actorUid, folderId })
      const shares = await this.ledger.readDocumentShares({ ownerUid: actorUid })
      const sharesByDocument = groupDocumentShares(shares)
      return {
        scope,
        employee_uid: actorUid,
        folder_id: folderId,
        folder: folderId ? this._publicDocumentFolder(foldersById.get(folderId), foldersById) : null,
        breadcrumb: documentFolderPath(foldersById, folderId),
        folders: folders
          .filter(folder => folder.parentFolderId === folderId)
          .map(folder => this._publicDocumentFolder(folder, foldersById)),
        documents: documents.map(document => this._publicDocumentView(document, {
          foldersById,
          employeesByUid,
          sharesByDocument,
          canEdit: true,
        })),
        shared_count: (await this.ledger.readSharedDocumentSummaries(actorUid)).length,
      }
    }

    if (action === 'read') {
      const documentId = assertString(args.document_id, 'document_id', { max: 64 })
      const access = await this._documentAccessUnsafe(actorUid, documentId, { allowAnyOwner: allowOwnerOverride })
      const { document, shares } = access
      const folders = await this.ledger.readDocumentFolders(document.ownerUid)
      const foldersById = new Map(folders.map(folder => [folder.id, folder]))
      const canEdit = allowOwnerOverride || access.isOwner
      const sharesByDocument = canEdit ? new Map([[document.id, shares]]) : null
      const metadata = this._publicDocumentView(document, {
        foldersById,
        employeesByUid,
        sharesByDocument,
        canEdit,
      })
      if (!canEdit) {
        const ownShare = shares.find(share => share.employeeUid === actorUid)
        if (ownShare) {
          metadata.shared_at = ownShare.sharedAt
          metadata.shared_by_uid = ownShare.sharedByUid
        }
      }
      const characters = Array.from(document.content ?? '')
      const requestedOffset = normalizeDocumentPageNumber(args.offset, 'offset', 0, { minimum: 0 })
      const maxChars = normalizeDocumentPageNumber(args.max_chars, 'max_chars', DEFAULT_DOCUMENT_READ_CHARS, {
        minimum: 1,
        maximum: MAX_DOCUMENT_READ_CHARS,
      })
      const start = Math.min(requestedOffset, characters.length)
      const end = Math.min(characters.length, start + maxChars)
      return {
        document: metadata,
        content: characters.slice(start, end).join(''),
        offset: start,
        requested_offset: requestedOffset,
        max_chars: maxChars,
        total_chars: characters.length,
        next_offset: end < characters.length ? end : null,
      }
    }

    if (action === 'create') {
      const ownerUidForCreate = allowOwnerOverride ? targetOwnerUid : actorUid
      const title = normalizeDocumentLabel(args.title, 'title', MAX_DOCUMENT_TITLE_CHARS)
      const folderId = normalizeOptionalFolderId(args.folder_id)
      const content = normalizeDocumentContent(args.content)
      const folders = await this.ledger.readDocumentFolders(ownerUidForCreate)
      const foldersById = new Map(folders.map(folder => [folder.id, folder]))
      if (folderId && !foldersById.has(folderId)) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      }
      const at = nowIso()
      const document = await this.ledger.createDocument({
        ownerUid: ownerUidForCreate,
        folderId,
        title,
        titleKey: documentKey(title),
        content,
        createdAt: at,
        updatedAt: at,
      })
      return {
        document: this._publicDocumentView(document, {
          foldersById,
          employeesByUid,
          sharesByDocument: new Map(),
          canEdit: true,
        }),
      }
    }

    if (action === 'update') {
      const documentId = assertString(args.document_id, 'document_id', { max: 64 })
      const access = await this._documentAccessUnsafe(actorUid, documentId, { allowAnyOwner: allowOwnerOverride })
      if (!allowOwnerOverride && !access.isOwner) {
        throw new TeamError('DOCUMENT_READ_ONLY', `document ${documentId} is shared read-only; only its owner can update it`)
      }
      const current = access.document
      const folders = await this.ledger.readDocumentFolders(current.ownerUid)
      const foldersById = new Map(folders.map(folder => [folder.id, folder]))
      const hasTitle = args.title !== undefined
      const hasFolder = args.folder_id !== undefined
      const hasContent = args.content !== undefined
      if (!hasTitle && !hasFolder && !hasContent) {
        throw new TeamError('INVALID_ARGS', 'update requires title, content, or folder_id')
      }
      const title = hasTitle ? normalizeDocumentLabel(args.title, 'title', MAX_DOCUMENT_TITLE_CHARS) : current.title
      const folderId = hasFolder ? normalizeOptionalFolderId(args.folder_id) : current.folderId
      if (folderId && !foldersById.has(folderId)) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      }
      const content = hasContent ? normalizeDocumentContent(args.content) : current.content
      const sharesByDocument = groupDocumentShares(access.shares)
      if (title === current.title && folderId === current.folderId && content === current.content) {
        return {
          document: this._publicDocumentView(current, {
            foldersById,
            employeesByUid,
            sharesByDocument,
            canEdit: true,
          }),
          notified: 0,
          changed: false,
        }
      }
      const updated = await this.ledger.updateDocument(documentId, {
        title,
        titleKey: documentKey(title),
        folderId,
        content,
        updatedAt: nowIso(),
      })
      if (!updated) throw new TeamError('DOCUMENT_NOT_FOUND', `no document ${documentId}`)
      const recipients = access.shares.map(share => share.employeeUid).filter(uid => uid !== current.ownerUid)
      if (recipients.length > 0) {
        await this._notifyDocumentMailUnsafe(updated, recipients, 'doc_updated', { employeesByUid, foldersById })
      }
      return {
        document: this._publicDocumentView(updated, {
          foldersById,
          employeesByUid,
          sharesByDocument,
          canEdit: true,
        }),
        notified: recipients.length,
        changed: true,
      }
    }

    if (action === 'delete') {
      const documentId = assertString(args.document_id, 'document_id', { max: 64 })
      const access = await this._documentAccessUnsafe(actorUid, documentId, { allowAnyOwner: allowOwnerOverride })
      if (!allowOwnerOverride && !access.isOwner) {
        throw new TeamError('DOCUMENT_READ_ONLY', `document ${documentId} is shared read-only; only its owner can delete it`)
      }
      const deleted = await this.ledger.deleteDocument(documentId)
      if (!deleted) throw new TeamError('DOCUMENT_NOT_FOUND', `no document ${documentId}`)
      return {
        deleted: true,
        document_id: documentId,
        title: deleted.title,
        owner_uid: deleted.ownerUid,
        removed_share_count: access.shares.length,
      }
    }

    if (action === 'share') {
      const documentId = assertString(args.document_id, 'document_id', { max: 64 })
      const access = await this._documentAccessUnsafe(actorUid, documentId, { allowAnyOwner: allowOwnerOverride })
      if (!allowOwnerOverride && !access.isOwner) {
        throw new TeamError('DOCUMENT_READ_ONLY', `document ${documentId} is shared read-only; only its owner can change sharing`)
      }
      const recipients = this._documentShareRecipients(access.document.ownerUid, args.employee_uids, employeesByUid)
      const at = nowIso()
      const result = await this.ledger.replaceDocumentShares(documentId, recipients, { sharedByUid: actorUid, at })
      if (result.added.length > 0) {
        const folders = await this.ledger.readDocumentFolders(access.document.ownerUid)
        await this._notifyDocumentMailUnsafe(access.document, result.added, 'doc_shared', {
          employeesByUid,
          foldersById: new Map(folders.map(folder => [folder.id, folder])),
          sharedAt: at,
        })
      }
      return {
        document_id: documentId,
        title: access.document.title,
        version: access.document.version,
        shared_with: result.shares.map(share => ({
          employee_uid: share.employeeUid,
          employee_name: employeesByUid.get(share.employeeUid)?.name ?? share.employeeUid,
          shared_at: share.sharedAt ?? null,
        })),
        added: result.added,
        removed: result.removed,
        notified: result.added.length,
      }
    }

    if (action === 'folder_create') {
      const ownerUidForCreate = allowOwnerOverride ? targetOwnerUid : actorUid
      const parentFolderId = normalizeOptionalFolderId(args.parent_folder_id)
      const name = normalizeDocumentLabel(args.name, 'name', MAX_DOCUMENT_FOLDER_NAME_CHARS)
      const folders = await this.ledger.readDocumentFolders(ownerUidForCreate)
      const foldersById = new Map(folders.map(folder => [folder.id, folder]))
      if (parentFolderId && !foldersById.has(parentFolderId)) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${parentFolderId}`)
      }
      if (documentFolderDepth(foldersById, parentFolderId) + 1 > MAX_DOCUMENT_FOLDER_DEPTH) {
        throw new TeamError('DOCUMENT_FOLDER_DEPTH_EXCEEDED', `folders can be nested at most ${MAX_DOCUMENT_FOLDER_DEPTH} levels deep`)
      }
      const at = nowIso()
      const folder = await this.ledger.createDocumentFolder({
        ownerUid: ownerUidForCreate,
        parentFolderId,
        name,
        nameKey: documentKey(name),
        createdAt: at,
        updatedAt: at,
      })
      const nextFolders = await this.ledger.readDocumentFolders(ownerUidForCreate)
      return { folder: this._publicDocumentFolder(folder, new Map(nextFolders.map(item => [item.id, item]))) }
    }

    if (action === 'folder_update') {
      const folderId = assertString(args.folder_id, 'folder_id', { max: 64 })
      const folder = await this.ledger.readDocumentFolder(folderId)
      if (!folder) throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      if (!allowOwnerOverride && folder.ownerUid !== actorUid) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      }
      const hasName = args.name !== undefined
      const hasParent = args.parent_folder_id !== undefined
      if (!hasName && !hasParent) throw new TeamError('INVALID_ARGS', 'folder_update requires name or parent_folder_id')
      const folders = await this.ledger.readDocumentFolders(folder.ownerUid)
      const foldersById = new Map(folders.map(item => [item.id, item]))
      const name = hasName ? normalizeDocumentLabel(args.name, 'name', MAX_DOCUMENT_FOLDER_NAME_CHARS) : folder.name
      const parentFolderId = hasParent ? normalizeOptionalFolderId(args.parent_folder_id) : folder.parentFolderId
      if (parentFolderId) {
        if (!foldersById.has(parentFolderId)) throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${parentFolderId}`)
        if (documentFolderIsWithin(foldersById, parentFolderId, folderId)) {
          throw new TeamError('DOCUMENT_FOLDER_CYCLE', 'a folder cannot be moved into itself or its descendant')
        }
      }
      if (documentFolderDepth(foldersById, parentFolderId) + documentFolderSubtreeHeight(foldersById, folderId) > MAX_DOCUMENT_FOLDER_DEPTH) {
        throw new TeamError('DOCUMENT_FOLDER_DEPTH_EXCEEDED', `folders can be nested at most ${MAX_DOCUMENT_FOLDER_DEPTH} levels deep`)
      }
      if (name === folder.name && parentFolderId === folder.parentFolderId) {
        return { folder: this._publicDocumentFolder(folder, foldersById) }
      }
      const saved = await this.ledger.saveDocumentFolder({
        id: folderId,
        parentFolderId,
        name,
        nameKey: documentKey(name),
        updatedAt: nowIso(),
      })
      if (!saved) throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      const nextFolders = await this.ledger.readDocumentFolders(folder.ownerUid)
      return { folder: this._publicDocumentFolder(saved, new Map(nextFolders.map(item => [item.id, item]))) }
    }

    if (action === 'folder_delete') {
      const folderId = assertString(args.folder_id, 'folder_id', { max: 64 })
      const folder = await this.ledger.readDocumentFolder(folderId)
      if (!folder) throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      if (!allowOwnerOverride && folder.ownerUid !== actorUid) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      }
      const deleted = await this.ledger.deleteDocumentFolder(folderId)
      if (!deleted) throw new TeamError('DOCUMENT_FOLDER_NOT_FOUND', `no folder ${folderId}`)
      return { deleted: true, folder_id: folderId, name: deleted.name, owner_uid: deleted.ownerUid }
    }

    throw new TeamError('INVALID_ARGS', `unknown document action ${action}`)
  }

  async _documentLibrarySnapshotUnsafe(employees) {
    const folders = await this.ledger.readDocumentFolders()
    const documents = await this.ledger.readDocumentSummaries()
    const shares = await this.ledger.readDocumentShares()
    const foldersById = new Map(folders.map(folder => [folder.id, folder]))
    const employeesByUid = new Map(employees.map(employee => [employee.uid, employee]))
    const sharesByDocument = groupDocumentShares(shares)
    return {
      employees: employees.map(employee => ({ uid: employee.uid, name: employee.name, enabled: employee.enabled })),
      folders: folders.map(folder => this._publicDocumentFolder(folder, foldersById)),
      documents: documents.map(document => this._publicDocumentView(document, {
        foldersById,
        employeesByUid,
        sharesByDocument,
        canEdit: true,
      })),
    }
  }

  async documents(args = {}) {
    const action = args.action
    if (!DOCUMENT_ACTIONS.includes(action)) {
      throw new TeamError('INVALID_ARGS', `action must be one of ${DOCUMENT_ACTIONS.join(', ')}`)
    }
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const { office } = await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
      const employees = await this.ledger.readAllEmployees()
      return this._runDocumentActionUnsafe({
        actorUid: caller.employee.uid,
        action,
        args,
        employees,
        allowOwnerOverride: false,
      })
    })
  }

  async getDocumentLibraryView(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const employees = await this.ledger.readAllEmployees()
      return this._documentLibrarySnapshotUnsafe(employees)
    })
  }

  async getDocumentForPanel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._ensureOfficeUnsafe(config, typeof args.sessionId === 'string' ? args.sessionId : undefined)
      const employees = await this.ledger.readAllEmployees()
      const documentId = assertString(args.document_id, 'document_id', { max: 64 })
      const document = await this.ledger.readDocument(documentId)
      if (!document) throw new TeamError('DOCUMENT_NOT_FOUND', `no document ${documentId}`)
      const folders = await this.ledger.readDocumentFolders(document.ownerUid)
      const foldersById = new Map(folders.map(folder => [folder.id, folder]))
      const shares = await this.ledger.readDocumentShares({ documentId })
      const employeesByUid = new Map(employees.map(employee => [employee.uid, employee]))
      return {
        document: this._publicDocumentView(document, {
          foldersById,
          employeesByUid,
          sharesByDocument: new Map([[documentId, shares]]),
          includeContent: true,
          canEdit: true,
        }),
      }
    })
  }

  async saveDocumentPanel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!actor?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to edit documents')
      const action = args.document_id ? 'update' : 'create'
      const result = await this._runDocumentActionUnsafe({
        actorUid: actor.uid,
        action,
        args,
        employees,
        allowOwnerOverride: true,
        ownerUid: args.owner_uid,
      })
      return { ...result, document_library: await this._documentLibrarySnapshotUnsafe(employees) }
    })
  }

  async deleteDocumentPanel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!actor?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to edit documents')
      const result = await this._runDocumentActionUnsafe({
        actorUid: actor.uid,
        action: 'delete',
        args,
        employees,
        allowOwnerOverride: true,
      })
      return { ...result, document_library: await this._documentLibrarySnapshotUnsafe(employees) }
    })
  }

  async setDocumentSharesPanel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!actor?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to edit documents')
      const result = await this._runDocumentActionUnsafe({
        actorUid: actor.uid,
        action: 'share',
        args,
        employees,
        allowOwnerOverride: true,
      })
      return { ...result, document_library: await this._documentLibrarySnapshotUnsafe(employees) }
    })
  }

  async saveDocumentFolderPanel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!actor?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to edit documents')
      const action = args.folder_id ? 'folder_update' : 'folder_create'
      const result = await this._runDocumentActionUnsafe({
        actorUid: actor.uid,
        action,
        args,
        employees,
        allowOwnerOverride: true,
        ownerUid: args.owner_uid,
      })
      return { ...result, document_library: await this._documentLibrarySnapshotUnsafe(employees) }
    })
  }

  async deleteDocumentFolderPanel(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      const office = await this._requirePrimaryUnsafe(config, args)
      const employees = await this.ledger.readAllEmployees()
      const actor = employees.find(employee => employee.uid === this._primaryPmUid(employees, office)) ?? null
      if (!actor?.enabled) throw new TeamError('EMPLOYEE_REQUIRED', 'the primary PM employee must be enabled to edit documents')
      const result = await this._runDocumentActionUnsafe({
        actorUid: actor.uid,
        action: 'folder_delete',
        args,
        employees,
        allowOwnerOverride: true,
      })
      return { ...result, document_library: await this._documentLibrarySnapshotUnsafe(employees) }
    })
  }

  async _authorizeTaskCollaborationUnsafe(config, state, office, args, task) {
    const caller = await this._resolveTeamToolCallerUnsafe(config, state, office, args)
    if (caller.kind === 'pm') return caller
    if (caller.kind === 'task-worker') {
      if (caller.taskId !== task.id) {
        throw new TeamError('TASK_ACCESS_DENIED', `this claim belongs to ${caller.taskId}; it cannot write ${task.id} collaboration material`)
      }
      return caller
    }
    const roleMember = (task.steps ?? []).some(roleId => caller.employee.roles.includes(roleId))
    if (roleMember || task.reporter_employee_uid === caller.employee.uid) return caller
    throw new TeamError('TASK_ACCESS_DENIED', `employee ${caller.employee.uid} (${caller.employee.name}) is not on task ${task.id}; only its workflow roles, reporter, PM and active worker may use its collaboration area`)
  }

  _taskMaterialsDir(taskId) {
    return path.join(this.materialsDir, taskId)
  }

  async _describeTaskMaterial(taskId, entry) {
    const file = path.join(this._taskMaterialsDir(taskId), entry.name)
    const stat = await fs.stat(file)
    return {
      name: entry.name,
      bytes: stat.size,
      updated_at: stat.mtime.toISOString(),
      relative_path: path.relative(this.root, file).split(path.sep).join('/'),
    }
  }

  async taskMaterials(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._readOfficeUnsafe()
      const taskId = assertString(args.task_id, 'task_id', { max: 40 })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      const caller = await this._authorizeTaskCollaborationUnsafe(config, state, office, args, task)
      const action = args.action
      if (!['list', 'read', 'write', 'append', 'delete', 'import'].includes(action)) {
        throw new TeamError('INVALID_ARGS', 'action must be list, read, write, append, delete, or import')
      }
      const dir = this._taskMaterialsDir(taskId)
      if (action === 'list') {
        let names = []
        try {
          names = (await fs.readdir(dir, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name)
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error
        }
        names.sort()
        const materials = []
        for (const name of names) materials.push(await this._describeTaskMaterial(taskId, { name }))
        return {
          task_id: taskId,
          action,
          directory: path.relative(this.root, dir).split(path.sep).join('/'),
          materials,
          count: materials.length,
          hint: 'This task-scoped area is shared by every role working this ticket, outside business source trees and all worktrees.',
        }
      }
      const name = sanitizeMaterialName(args.name)
      const file = path.join(dir, name)
      if (action === 'read') {
        let content
        try {
          content = await fs.readFile(file, 'utf8')
        } catch (error) {
          if (error?.code === 'ENOENT') throw new TeamError('TASK_MATERIAL_NOT_FOUND', `no task material "${name}" on ${taskId}`)
          throw error
        }
        if (content.includes('\u0000')) {
          throw new TeamError('TASK_MATERIAL_BINARY', `task material "${name}" looks binary; download it by its path instead of reading it as text`)
        }
        const offset = args.offset === undefined ? 0 : args.offset
        if (!Number.isInteger(offset) || offset < 0) throw new TeamError('INVALID_ARGS', 'offset must be a non-negative integer')
        const requested = args.max_chars === undefined ? DEFAULT_DOCUMENT_READ_CHARS : args.max_chars
        if (!Number.isInteger(requested) || requested < 1 || requested > MAX_DOCUMENT_READ_CHARS) {
          throw new TeamError('INVALID_ARGS', `max_chars must be an integer between 1 and ${MAX_DOCUMENT_READ_CHARS}`)
        }
        return {
          task_id: taskId,
          action,
          material: await this._describeTaskMaterial(taskId, { name }),
          offset,
          chars: countChars(content),
          content: Array.from(content).slice(offset, offset + requested).join(''),
          truncated: offset + requested < countChars(content),
        }
      }
      if (action === 'write' || action === 'append') {
        const content = assertString(args.content, 'content', { required: action === 'write', max: MAX_TASK_MATERIAL_TEXT })
        let nextContent = content
        if (action === 'append') {
          let previous = ''
          try {
            previous = await fs.readFile(file, 'utf8')
          } catch (error) {
            if (error?.code !== 'ENOENT') throw error
          }
          if (previous && content && !previous.endsWith('\n')) nextContent = `${previous}\n${content}`
          else nextContent = `${previous}${content}`
          if (nextContent.length > MAX_TASK_MATERIAL_TEXT) {
            throw new TeamError('TASK_MATERIAL_TOO_LARGE', `task material "${name}" would exceed ${MAX_TASK_MATERIAL_TEXT} characters`)
          }
        }
        await fs.mkdir(dir, { recursive: true })
        await this._writeFileAtomic(file, nextContent)
        const at = nowIso()
        await this._appendEvent({
          event: 'task_material_written',
          taskId,
          role: caller.employee.roles[0] ?? null,
          employeeUid: caller.employee.uid,
          name,
          action,
          bytes: Buffer.byteLength(nextContent, 'utf8'),
        })
        return {
          task_id: taskId,
          action,
          material: await this._describeTaskMaterial(taskId, { name }),
          written_at: at,
          written_by: caller.employee.uid,
        }
      }
      if (action === 'delete') {
        try {
          await fs.unlink(file)
        } catch (error) {
          if (error?.code === 'ENOENT') throw new TeamError('TASK_MATERIAL_NOT_FOUND', `no task material "${name}" on ${taskId}`)
          throw error
        }
        await this._appendEvent({
          event: 'task_material_deleted',
          taskId,
          employeeUid: caller.employee.uid,
          name,
        })
        return { task_id: taskId, action, deleted: true, name }
      }
      // action === 'import'
      const sourcePath = assertString(args.source_path, 'source_path', { max: 1000 })
      const source = path.resolve(this.root, sourcePath)
      const insideRoot = relativeInside(this.root, source)
      if (!insideRoot) throw new TeamError('INVALID_ARGS', 'source_path must stay inside the project workspace')
      if (caller.kind === 'task-worker') {
        const allowedRoots = [
          path.join(this.dir, 'materials', taskId),
          ...this._taskRepoIds(task).map(repoId => repoId === DEFAULT_REPO_ID
            ? path.join(this.dir, 'worktrees', taskId)
            : path.join(this.dir, 'worktrees', repoId, taskId)),
        ]
        if (!allowedRoots.some(root => relativeInside(root, source))) {
          throw new TeamError('TASK_ACCESS_DENIED', `a task worker may import only from its own worktrees or the shared materials area of ${taskId}`)
        }
      }
      const sourceStat = await fs.stat(source).catch(() => null)
      if (!sourceStat || !sourceStat.isFile()) throw new TeamError('INVALID_ARGS', `source_path ${sourcePath} is not a readable file`)
      if (sourceStat.size > MAX_TASK_MATERIAL_BYTES) {
        throw new TeamError('TASK_MATERIAL_TOO_LARGE', `source file is ${sourceStat.size} bytes; task materials are limited to ${MAX_TASK_MATERIAL_BYTES} bytes`)
      }
      await fs.mkdir(dir, { recursive: true })
      await fs.copyFile(source, file)
      await this._appendEvent({
        event: 'task_material_imported',
        taskId,
        employeeUid: caller.employee.uid,
        name,
        source: path.relative(this.root, source).split(path.sep).join('/'),
      })
      return {
        task_id: taskId,
        action,
        material: await this._describeTaskMaterial(taskId, { name }),
        imported_from: path.relative(this.root, source).split(path.sep).join('/'),
      }
    })
  }

  async taskProgress(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const office = await this._readOfficeUnsafe()
      const taskId = assertString(args.task_id, 'task_id', { max: 40 })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (['delivered', 'cancelled'].includes(task.status)) {
        throw new TeamError('TASK_NOT_EDITABLE', `task ${taskId} is ${task.status}; pre-work progress can only be recorded on an open ticket`)
      }
      const caller = await this._authorizeTaskCollaborationUnsafe(config, state, office, args, task)
      const kind = assertString(args.kind ?? args.delivery_kind ?? 'prework', 'kind', { max: 40 })
      if (!TASK_PROGRESS_KINDS.includes(kind)) {
        throw new TeamError('INVALID_ARGS', `kind must be one of ${TASK_PROGRESS_KINDS.join(', ')}`)
      }
      const summary = assertString(args.summary, 'summary', { max: 8000 })
      const evidence = assertString(args.evidence, 'evidence', { required: false, max: 8000 })
      let targetVersionId = null
      if (args.target_version_id !== undefined && args.target_version_id !== null && args.target_version_id !== '') {
        targetVersionId = this._assertVersionId(args.target_version_id)
        const version = (await this._listVersionsUnsafe()).find(item => item.id === targetVersionId)
        if (!version) throw new TeamError('VERSION_NOT_FOUND', `no version ${targetVersionId}`)
      }
      const at = nowIso()
      const entry = {
        at,
        kind,
        summary,
        evidence,
        target_version_id: targetVersionId,
        employee_uid: caller.employee.uid,
        employee_name: caller.employee.name,
        role: caller.kind === 'pm' ? 'pm' : caller.employee.roles[0] ?? null,
        task_status: task.status,
        version_id: task.version_id ?? null,
      }
      task.prework = [...(task.prework ?? []), entry].slice(-MAX_PREWORK_ENTRIES)
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'task_progress_recorded',
        taskId,
        kind,
        employeeUid: caller.employee.uid,
        targetVersionId,
        summary,
      })
      return {
        recorded: true,
        task_id: taskId,
        revision: task.revision,
        status: task.status,
        version_id: task.version_id ?? null,
        prework_count: task.prework.length,
        entry,
        hint: task.version_id
          ? 'This is recorded as preparation evidence; it does not replace the ticket workflow or delivery.'
          : 'The ticket is still unversioned/not started, but this planning pre-work, blocker reason or target-version intent is now durably recorded in the ledger.',
      }
    })
  }

  async teamTools(args = {}) {
    const action = args.action
    if (action === 'list') return this.listTeamTools(args)
    if (action === 'describe') return this.describeTeamTool(args)
    if (action === 'call') return this.invokeTeamTool(args)
    if (action === 'propose') return this.proposeTeamTool(args)
    throw new TeamError('INVALID_ARGS', 'action must be list, describe, call, or propose')
  }
}
