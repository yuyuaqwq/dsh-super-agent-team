import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomInt, randomUUID } from 'node:crypto'
import { exec, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TeamError } from './team-errors.mjs'
import { buildTeamTemplateApplyPlan } from './team-templates.mjs'

export { TeamError } from './team-errors.mjs'

export const TEAM_DIR = '.super-team'
export const SCHEMA_VERSION = 1
export const DEFAULT_STEPS = ['planner', 'developer', 'tester', 'auditor']

const ROLE_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/
const PRIORITY_RANK = { high: 0, normal: 1, low: 2 }
const MAX_STEPS = 16
const MAX_MEMORY_NOTE_CHARS = 6000
const MAX_MEMORY_REPLACE_CHARS = 60000
const DEFAULT_MEMORY_EXCERPT_CHARS = 1600
const DEFAULT_PM_MEMORY_EXCERPT_CHARS = 1200
const MAX_MEMORY_READ_CHARS = 12000
const MAX_MEMORY_SEARCH_RESULTS = 20
const MAX_SUPPORTING_CONTEXT_CHARS = 10000
const MAX_WORKER_MEMORY_EXCERPT_CHARS = 5000
const NO_VALUE_RE = /^(none|n\/a|无|没有)$/i
const MIN_ROLE_WAKE_MINUTES = 5
const MAX_ROLE_WAKE_MINUTES = 1440
const DEFAULT_ROLE_WAKE_MINUTES = 30
const MAX_CODENAME_CHARS = 40
const MAX_ROLE_CHAT_MESSAGE_CHARS = 4000
const MAX_PARALLEL_WORKERS = 8
const DEFAULT_INTEGRATION_TIMEOUT_MS = 300000
const MIN_INTEGRATION_TIMEOUT_MS = 1000
const MAX_INTEGRATION_TIMEOUT_MS = 3600000
const MAX_INTEGRATION_COMMAND_CHARS = 2000
const DEFAULT_SERIAL_ROLES = ['tester', 'auditor']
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

function normalizeRoleCodename(raw, roleId) {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} codename must be a string when present`)
  }
  const codename = raw.trim()
  if (!codename) return null
  if (codename.length > MAX_CODENAME_CHARS) {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} codename is longer than ${MAX_CODENAME_CHARS} characters`)
  }
  return codename
}

function normalizeRoleWake(raw, roleId) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} wake must be an object like { "enabled": true, "every_minutes": 30 }`)
  }
  if (source.enabled !== undefined && typeof source.enabled !== 'boolean') {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} wake.enabled must be a boolean`)
  }
  const every = source.every_minutes ?? source.everyMinutes
  if (every !== undefined && (!Number.isInteger(every) || every < MIN_ROLE_WAKE_MINUTES || every > MAX_ROLE_WAKE_MINUTES)) {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} wake.every_minutes must be an integer between ${MIN_ROLE_WAKE_MINUTES} and ${MAX_ROLE_WAKE_MINUTES}`)
  }
  return {
    enabled: source.enabled === true,
    every_minutes: every ?? DEFAULT_ROLE_WAKE_MINUTES,
  }
}

function generateRoleCodename(used = new Set()) {
  const available = CODENAME_POOL.filter((name) => !used.has(name))
  if (available.length > 0) return available[randomInt(available.length)]
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidates = CODENAME_POOL.map((name) => `${name}${suffix}`).filter((name) => !used.has(name))
    if (candidates.length > 0) return candidates[randomInt(candidates.length)]
  }
  throw new TeamError('CODENAME_POOL_EXHAUSTED', 'no unique role codename is available')
}

function codenamesInUse(roles = {}, excludeRoleId = null) {
  const used = new Set()
  for (const [roleId, role] of Object.entries(roles)) {
    if (roleId === excludeRoleId) continue
    if (typeof role?.codename === 'string' && role.codename.trim()) used.add(role.codename.trim())
  }
  return used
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
  const locks = scopes.map(normalizeWriteScope).filter(Boolean)
  return locks.length > 0 ? locks : ['*']
}

function writeScopesOverlap(a, b) {
  if (a === '*' || b === '*') return true
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

function writeScopesConflict(left, right) {
  const a = taskWriteLocks(left)
  const b = taskWriteLocks(right)
  return a.some((scope) => b.some((other) => writeScopesOverlap(scope, other)))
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

function makeDefaultConfig(projectName, { codenames = true } = {}) {
  const createdAt = nowIso()
  const roles = structuredClone(DEFAULT_ROLE_DEFS)
  const usedCodenames = new Set()
  for (const role of Object.values(roles)) {
    role.model = null
    role.wake = { enabled: false, every_minutes: DEFAULT_ROLE_WAKE_MINUTES }
    role.codename = codenames ? generateRoleCodename(usedCodenames) : null
    if (role.codename) usedCodenames.add(role.codename)
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    project: { name: projectName, goal: '' },
    createdAt,
    settings: {
      maxFailures: 3,
      staleAfterMinutes: 30,
      memoryWarnChars: 8000,
      memoryExcerptChars: DEFAULT_MEMORY_EXCERPT_CHARS,
      pmMemoryExcerptChars: DEFAULT_PM_MEMORY_EXCERPT_CHARS,
      recentDeliveriesInStatus: 5,
      defaultSteps: [...DEFAULT_STEPS],
      maxParallelWorkers: 1,
      integrationCommand: '',
      integrationTimeoutMs: DEFAULT_INTEGRATION_TIMEOUT_MS,
      serialRoles: [...DEFAULT_SERIAL_ROLES],
      roleConcurrency: {},
      lockLeaseMinutes: 60,
    },
    roles,
  }
}

function makeDefaultState() {
  return { schemaVersion: SCHEMA_VERSION, nextTaskNumber: 1, tasks: [], updatedAt: nowIso() }
}

function normalizeRoleModel(rawModel, roleId) {
  if (rawModel === undefined || rawModel === null) return null
  if (typeof rawModel === 'string' && (rawModel.trim() === '' || rawModel.trim().toLowerCase() === 'inherit')) return null
  if (typeof rawModel !== 'object' || Array.isArray(rawModel)) {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} model must be null or an object like { "provider": "...", "model": "..." }`)
  }
  const provider = typeof rawModel.provider === 'string' ? rawModel.provider.trim() : ''
  const model = typeof rawModel.model === 'string' ? rawModel.model.trim() : ''
  if (!provider || !model) {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} model must include non-empty provider and model`)
  }
  const rawEffort = rawModel.reasoning_effort ?? rawModel.reasoningEffort
  if (rawEffort !== undefined && rawEffort !== null && typeof rawEffort !== 'string') {
    throw new TeamError('CONFIG_INVALID', `role ${roleId} model reasoning_effort must be a string when present`)
  }
  const reasoningEffort = typeof rawEffort === 'string' ? rawEffort.trim() : ''
  return {
    provider,
    model,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  }
}

function normalizeConfig(raw, projectName) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('CONFIG_INVALID', '.super-team/config.json must contain a JSON object')
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new TeamError('CONFIG_INVALID', `.super-team/config.json has unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)}`)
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
    const charter = typeof def.charter === 'string' && def.charter.trim()
      ? def.charter.trim()
      : '执行分配给该岗位的工作。'
    if (charter.length > 8000) throw new TeamError('CONFIG_INVALID', `role ${roleId} charter is too long`)
    roles[roleId] = {
      name,
      assignable: def.assignable === undefined ? roleId !== 'pm' : Boolean(def.assignable),
      charter,
      model: normalizeRoleModel(def.model, roleId),
      codename: normalizeRoleCodename(def.codename, roleId),
      wake: normalizeRoleWake(def.wake, roleId),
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
  const configuredSteps = Array.isArray(rawSettings.defaultSteps) && rawSettings.defaultSteps.length > 0
    ? rawSettings.defaultSteps.filter(step => typeof step === 'string' && roles[step]?.assignable).slice(0, MAX_STEPS)
    : []
  const defaultSteps = configuredSteps.length > 0
    ? configuredSteps
    : Object.entries(roles).filter(([, role]) => role.assignable).map(([roleId]) => roleId).slice(0, MAX_STEPS)
  const maxParallelWorkers = Number.isInteger(rawSettings.maxParallelWorkers)
    ? Math.min(MAX_PARALLEL_WORKERS, Math.max(1, rawSettings.maxParallelWorkers))
    : defaults.settings.maxParallelWorkers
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
  const serialRoles = Array.isArray(rawSettings.serialRoles)
    ? [...new Set(rawSettings.serialRoles.filter(roleId => typeof roleId === 'string' && roles[roleId]?.assignable))]
    : defaults.settings.serialRoles.filter(roleId => roles[roleId]?.assignable)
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
  const settings = {
    maxFailures: positiveInt(rawSettings.maxFailures, defaults.settings.maxFailures),
    staleAfterMinutes: positiveInt(rawSettings.staleAfterMinutes, defaults.settings.staleAfterMinutes),
    memoryWarnChars: positiveInt(rawSettings.memoryWarnChars, defaults.settings.memoryWarnChars),
    memoryExcerptChars: Math.min(memoryExcerptChars, MAX_WORKER_MEMORY_EXCERPT_CHARS),
    pmMemoryExcerptChars: Math.min(pmMemoryExcerptChars, MAX_MEMORY_READ_CHARS),
    recentDeliveriesInStatus: positiveInt(rawSettings.recentDeliveriesInStatus, defaults.settings.recentDeliveriesInStatus),
    defaultSteps,
    maxParallelWorkers,
    integrationCommand,
    integrationTimeoutMs,
    serialRoles,
    roleConcurrency,
    lockLeaseMinutes,
  }
  const rawProject = raw.project && typeof raw.project === 'object' ? raw.project : {}
  return {
    ...raw,
    schemaVersion: SCHEMA_VERSION,
    project: {
      name: typeof rawProject.name === 'string' ? rawProject.name : projectName,
      goal: typeof rawProject.goal === 'string' ? rawProject.goal : '',
    },
    settings,
    roles,
  }
}

function validateState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tasks)) {
    throw new TeamError('STATE_INVALID', '.super-team/state.json is malformed')
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new TeamError('STATE_INVALID', `.super-team/state.json has unsupported schemaVersion ${JSON.stringify(raw.schemaVersion)}`)
  }
  if (!Number.isSafeInteger(raw.nextTaskNumber) || raw.nextTaskNumber < 1) raw.nextTaskNumber = 1
  for (const task of raw.tasks) {
    // Task ids are generated; this guard catches hand-edited or corrupt records.
    if (!task || typeof task.id !== 'string' || !/^T\d+$/.test(task.id)) {
      throw new TeamError('STATE_INVALID', 'state contains a task with an invalid id')
    }
    if (!Array.isArray(task.steps) || !Array.isArray(task.feedback)) {
      throw new TeamError('STATE_INVALID', `task ${task.id} is malformed`)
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

function memoryHeader(roleId, role) {
  return `# Role memory — ${role.name} (${roleId})\n\nPrivate long-term memory for this role. Keep notes concise, factual, non-sensitive, and reusable. Do not store credentials, private user data, or raw model reasoning.\n\n`
}

function sanitizeWorkerName(roleId, taskId, attempt) {
  const short = ROLE_SHORT[roleId] ?? (roleId.replace(/[^a-z0-9]/g, '').slice(0, 6) || 'worker')
  let name = `${short}-${String(taskId).toLowerCase()}-${attempt}`.replace(/[^a-z0-9-]/g, '').slice(0, 32)
  if (!/^[a-z]/.test(name)) name = `w-${name}`.slice(0, 32)
  return name
}

function roleDisplay(roleId, role) {
  return `${role.name}（${roleId}）`
}

function taskHandoff(config, task, memoryText = '') {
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
    sections.push('', `### Step ${index + 1} · ${roleDisplay(roleId, config.roles[roleId])}`,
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
  sections.push('', '## Private long-term memory for this role', memoryText || '无。')
  return sections.join('\n')
}

function workPacket(config, task, root, memoryText, handoffPath) {
  const roleId = task.steps[task.currentIndex]
  const role = config.roles[roleId]
  const feedback = task.feedback.slice(-3).reverse()
  const decisions = (task.decisions ?? []).slice(-3).reverse()
  const memory = tailText(memoryText, config.settings.memoryExcerptChars)
  const reviewRole = roleId === 'tester' || roleId === 'auditor'
  const allowedOutcomes = reviewRole ? 'done | changes | blocked' : 'done | blocked'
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
    `- Role: ${roleDisplay(roleId, role)}`,
    `- Step: ${task.currentIndex + 1}/${task.steps.length}`,
    `- Attempt: ${task.failures + 1}`,
    `- Priority: ${task.priority}`,
    `- Workspace: ${root}`,
    '',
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
    '## Role charter',
    role.charter,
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
    '- Complete only this assignment. Do not create, claim, complete, or otherwise manage team tasks; the PM owns the ledger.',
    '- Do not talk to the human directly or ask them questions. If human input is needed, finish with OUTCOME: blocked and explain exactly what is needed.',
    '',
    '## Required final response format',
    `OUTCOME: ${allowedOutcomes}`,
    'SUMMARY: what you did, or exactly why you could not proceed',
    'EVIDENCE: real files, commands, test results, or review findings (write "none" if there is none)',
    'RISKS: remaining risks or follow-ups (write "none" if there is none)',
    'MEMORY: at most 1-2 durable, non-sensitive lessons for this role future work, or "none"',
    '',
    'The PM parses these labels. Use the labels exactly, each on its own line, and do not hide failed checks.',
  ].join('\n')
  const sections = [
    { heading: '## Private long-term memory for this role', content: memory.text, maxChars: config.settings.memoryExcerptChars },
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
    details.push('', `### ${roleDisplay(roleId, role)}`, `Summary: ${boundedText(result.summary, 900).text}`)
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
  for (const key of Object.keys(task.results)) {
    if (Number(key) >= startIndex) delete task.results[key]
  }
}

function countChars(text) {
  return text.length
}

export function createDefaultConfig(projectName) {
  return makeDefaultConfig(projectName)
}

export class TeamStore {
  constructor(root) {
    this.root = path.resolve(root)
    this.dir = path.join(this.root, TEAM_DIR)
    this.configFile = path.join(this.dir, 'config.json')
    this.stateFile = path.join(this.dir, 'state.json')
    this.officeFile = path.join(this.dir, 'office.json')
    this.eventsFile = path.join(this.dir, 'events.jsonl')
    this.boardFile = path.join(this.dir, 'BOARD.md')
    this.rolesDir = path.join(this.dir, 'roles')
    this.deliveriesDir = path.join(this.dir, 'deliveries')
  }

  async _lock(fn) {
    return withRootLock(this.root, fn)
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

  _memoryFile(roleId) {
    return path.join(this.rolesDir, roleId, 'memory.md')
  }

  async _prepareWorkPacket(config, task) {
    const roleId = task.steps[task.currentIndex]
    const memoryText = await this._readMemory(roleId)
    const memoryForPacket = filterMemoryForTask(memoryText, task.memory_filter)
    const stem = `${task.active.workerName}-s${task.currentIndex + 1}-${randomUUID()}`
    const handoffPath = path.join(this.dir, 'handoffs', task.id, `${stem}.context.md`)
    const promptPath = path.join(this.dir, 'handoffs', task.id, `${stem}.prompt.md`)
    let instruction = workPacket(config, task, this.root, memoryForPacket, handoffPath)
    if (task.worktree) {
      instruction += [
        '',
        '【隔离工作区】',
        `本次任务在独立 git worktree 中执行：${task.worktree.path}（分支 ${task.worktree.branch}）。`,
        `本次测试/审计证据必须绑定基线 commit ${task.worktree.baseCommit ?? '未知'}；报告 EVIDENCE 时写清该 commit（或说明你在其之上未提交的改动）。`,
        `主工作区是 ${this.root}，任务账本的唯一权威副本在 ${path.join(this.root, TEAM_DIR)}。`,
        '只在你自己的 worktree 里修改文件；不要修改主工作区，也不要改别的任务的 worktree。worktree 里可能带有旧的 `.super-team` 跟踪文件，不要把其中的 task/state 当作最新账本，也不要改它。',
        '不要自行 merge / rebase / cherry-pick 到主分支或别的分支；集成由 Host 在当前步骤完成时串行执行。除非工作包明确要求解决某个冲突，否则不要动主分支。',
        '测试、构建和证据都必须在你的 worktree 当前目录下真实执行；证据里写清文件路径、命令和结果，不要引用主工作区的旧结果冒充本次验证。',
      ].join('\n')
    }
    await this._writeFileAtomic(handoffPath, taskHandoff(config, task, memoryText))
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

  _modelForStep(config, task, index) {
    const roleId = task.steps[index]
    return task.model_overrides?.[`step:${index}`]
      ?? task.model_overrides?.[roleId]
      ?? config.roles[roleId]?.model
      ?? null
  }

  async _ensureRoles(config) {
    for (const [roleId, role] of Object.entries(config.roles)) {
      const dir = path.join(this.rolesDir, roleId)
      await fs.mkdir(dir, { recursive: true })
      const file = this._memoryFile(roleId)
      try {
        await fs.access(file)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
        await this._writeFileAtomic(file, memoryHeader(roleId, role))
      }
    }
  }

  async _readMemory(roleId) {
    try {
      return await fs.readFile(this._memoryFile(roleId), 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return ''
      throw error
    }
  }

  async _appendMemory(roleId, content, taskId) {
    const text = String(content ?? '').trim()
    if (!text || NO_VALUE_RE.test(text)) return false
    if (text.length > MAX_MEMORY_NOTE_CHARS) {
      throw new TeamError('MEMORY_NOTE_TOO_LONG', `memory note is ${text.length} chars; keep it under ${MAX_MEMORY_NOTE_CHARS} chars`)
    }
    const flat = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join('\n  ')
    const stamp = nowIso()
    const line = `- [${stamp}]${taskId ? ` [${taskId}]` : ''} ${flat}\n`
    await fs.appendFile(this._memoryFile(roleId), line, 'utf8')
    return true
  }

  _memoryHeader(roleId, role) {
    return memoryHeader(roleId, role)
  }

  async _initUnsafe() {
    await fs.mkdir(this.dir, { recursive: true })
    let wroteAny = false
    const rawConfig = await this._readJson(this.configFile, () => {
      wroteAny = true
      return makeDefaultConfig(path.basename(this.root))
    })
    if (!(await fileExists(this.configFile))) await this._writeJson(this.configFile, rawConfig)
    const config = normalizeConfig(rawConfig, path.basename(this.root))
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
    await this._ensureRoles(config)
    const state = await this._readJson(this.stateFile, () => {
      wroteAny = true
      return makeDefaultState()
    })
    validateState(state)
    if (!state.updatedAt) state.updatedAt = nowIso()
    if (!(await fileExists(this.stateFile))) {
      await this._writeJson(this.stateFile, state)
    }
    if (wroteAny) {
      await this._writeBoard(config, state)
    }
    return { config, state }
  }

  _makeOffice(config, sessionId) {
    const at = nowIso()
    return {
      schemaVersion: 1,
      pmSessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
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
    let office = await this._readOfficeUnsafe()
    let newlyBound = false
    if (office === null) {
      office = this._makeOffice(config, normalizedSessionId)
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
    await fs.appendFile(this.eventsFile, `${JSON.stringify(entry)}\n`, 'utf8')
  }

  async _saveState(config, state) {
    state.updatedAt = nowIso()
    await this._writeJson(this.stateFile, state)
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
      '> Generated by dsh-super-agent-team from `.super-team/state.json`. Do not edit this file by hand; use the team tools.',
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
    lines.push('', '## 角色与记忆位置')
    for (const [roleId, role] of Object.entries(config.roles)) {
      lines.push(`- ${roleId} (${role.name}): \`.super-team/roles/${roleId}/memory.md\``)
    }
    lines.push('')
    await this._writeFileAtomic(this.boardFile, lines.join('\n'))
  }

  async status(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : undefined
      const { office, newlyBound } = await this._ensureOfficeUnsafe(config, sessionId)
      const isPrimaryPm = !sessionId || !office.pmSessionId || office.pmSessionId === sessionId
      if (sessionId && isPrimaryPm) {
        const at = nowIso()
        const lastSeen = Date.parse(office.lastSeenAt)
        if (!Number.isFinite(lastSeen) || Date.now() - lastSeen > 60000) {
          office.lastSeenAt = at
          await this._writeJson(this.officeFile, office)
        }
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
        const stale = task.active?.startedAt
          ? Date.now() - Date.parse(task.active.startedAt) > config.settings.staleAfterMinutes * 60000
          : false
        return {
          task_id: task.id,
          title: task.title,
          kind,
          role: roleId,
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
        let canClaim = hasCapacity
          && !role?.wake?.enabled
          && this._dependenciesSatisfied(task, state)
          && this._roleActiveCount(state, roleId) < this._roleQuota(config, roleId)
        if (canClaim) {
          try {
            this._checkWriteAndResourceLocks(config, state, task)
          } catch {
            canClaim = false
          }
        }
        ready.push({
          task_id: task.id,
          title: task.title,
          kind: 'work',
          role: roleId,
          role_name: role?.name ?? roleId,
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
          kind: 'delivery',
          role: 'pm',
          priority: task.priority,
          can_claim: !anotherDelivery,
        })
      }
      const needsHuman = state.tasks.filter(task => task.status === 'needs_human').map(task => ({
        task_id: task.id,
        title: task.title,
        question: task.gate?.question ?? '',
        options: task.gate?.options ?? [],
        asked_at: task.gate?.askedAt ?? '',
        resume_status: task.gate?.resumeStatus ?? 'pending',
      }))
      const recentlyDelivered = args.include_delivered === true
        ? state.tasks.filter(task => task.status === 'delivered')
          .sort((a, b) => String(b.deliveredAt ?? '').localeCompare(String(a.deliveredAt ?? '')))
          .slice(0, config.settings.recentDeliveriesInStatus)
          .map(task => ({ task_id: task.id, title: task.title, delivered_at: task.deliveredAt, delivery_path: task.deliveryPath }))
        : undefined
      const memory = []
      let pmMemoryText = ''
      for (const [roleId, role] of Object.entries(config.roles)) {
        const text = await this._readMemory(roleId)
        if (roleId === 'pm') pmMemoryText = text
        memory.push({
          role: roleId,
          name: role.name,
          codename: role.codename ?? null,
          assignable: role.assignable,
          chars: countChars(text),
          needs_compaction: countChars(text) > config.settings.memoryWarnChars,
        })
      }
      const pmMemoryStats = memory.find(item => item.role === 'pm')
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
          codename: def.codename ?? null,
          assignable: def.assignable,
          model: def.model ?? null,
          autonomous: Boolean(def.wake?.enabled),
          wake: { ...def.wake },
        })),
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
          ...(readiness.reason ? { reason: readiness.reason } : {}),
        },
        needs_human: needsHuman,
        ...(recentlyDelivered ? { recently_delivered: recentlyDelivered } : {}),
        role_memory: memory,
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
        },
      }
    })
  }

  async taskCreate(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const title = assertString(args.title, 'title', { max: 300 })
      const objective = assertString(args.objective, 'objective', { max: 12000 })
      const acceptance = assertString(args.acceptance, 'acceptance', { max: 12000 })
      const context = assertString(args.context, 'context', { required: false, max: 12000 })
      const goal = assertString(args.goal, 'goal', { required: false, max: 4000 })
      const priority = args.priority === undefined ? 'normal' : args.priority
      if (!['high', 'normal', 'low'].includes(priority)) {
        throw new TeamError('INVALID_ARGS', 'priority must be high, normal, or low')
      }
      const writeScopes = assertStringArray(args.write_scopes, 'write_scopes', { maxItems: 50 })
      const dependsOn = assertStringArray(args.depends_on, 'depends_on', { maxItems: 32 })
      for (const dependencyId of dependsOn) {
        if (!state.tasks.some(item => item.id === dependencyId)) {
          throw new TeamError('INVALID_ARGS', `depends_on references unknown task ${dependencyId}`)
        }
      }
      let steps = assertStringArray(args.steps, 'steps', { maxItems: MAX_STEPS })
      if (steps.length === 0) {
        steps = [...config.settings.defaultSteps]
      }
      for (const roleId of steps) {
        const role = this._role(config, roleId)
        if (!role.assignable) throw new TeamError('INVALID_ARGS', `role ${roleId} cannot be assigned task steps`)
      }
      const modelOverrides = normalizeTaskModelOverrides(args.model_overrides, steps, config)
      const budget = normalizeTaskBudget(args.budget)
      const memoryFilter = assertStringArray(args.memory_filter, 'memory_filter', { maxItems: 10 })
      for (const keyword of memoryFilter) {
        if (keyword.length > 80) throw new TeamError('INVALID_ARGS', 'memory_filter entries must be at most 80 characters')
      }
      const id = `T${String(state.nextTaskNumber).padStart(4, '0')}`
      const at = nowIso()
      state.nextTaskNumber += 1
      if (goal && goal !== config.project.goal) config.project.goal = goal
      const task = {
        id,
        title,
        objective,
        acceptance,
        context,
        priority,
        write_scopes: writeScopes,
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
        feedback: [],
        decisions: [],
        history: [],
        gate: null,
        createdAt: at,
        updatedAt: at,
        createdBy: 'pm',
        deliveredAt: null,
        deliveryPath: null,
      }
      state.tasks.push(task)
      await this._writeJson(this.configFile, config)
      await this._saveState(config, state)
      await this._appendEvent({ event: 'task_created', taskId: id, role: 'pm', steps, priority, title })
      return {
        task_id: id,
        title,
        status: 'pending',
        steps,
        current_role: steps[0],
        priority,
        total_steps: steps.length,
        depends_on: [...new Set(dependsOn)],
        model_overrides: modelOverrides,
        budget,
        memory_filter: [...new Set(memoryFilter)],
        hint: 'Call superteam_status, then claim the task when it is the next work to execute.',
      }
    })
  }

  async claim(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status === 'active') throw new TeamError('TASK_ALREADY_ACTIVE', `task ${taskId} already has an active step`)
      if (task.status === 'delivering') throw new TeamError('TASK_ALREADY_DELIVERING', `task ${taskId} is already being delivered`)
      if (task.status === 'needs_human') throw new TeamError('NEEDS_HUMAN', `task ${taskId} is waiting for a human decision; ask the user and call superteam_resume`)
      if (task.status === 'delivered') throw new TeamError('TASK_ALREADY_DELIVERED', `task ${taskId} was already delivered`)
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
        if (role.wake?.enabled) {
          throw new TeamError('AUTONOMOUS_ROLE', `role ${roleId} is an autonomous role; it claims its own steps through the bound role seat. Let the seat wake and work this step; do not dispatch a temporary worker for it.`)
        }
        if (!this._dependenciesSatisfied(task, state)) {
          const pendingDependencies = (task.depends_on ?? [])
            .filter(dependencyId => !state.tasks.some(other => other.id === dependencyId && other.status === 'delivered'))
          throw new TeamError('DEPENDENCIES_PENDING', `task ${taskId} depends on undelivered task(s): ${pendingDependencies.join(', ')}`)
        }
        const readiness = await this._parallelReadiness(config, state)
        let effectiveMax = readiness.available ? readiness.effective : 1
        if (running.length >= effectiveMax) {
          if (effectiveMax === 1) {
            throw new TeamError('ANOTHER_TASK_ACTIVE', `task ${running[0].id} is still ${running[0].status}; finish it before claiming ${taskId}`)
          }
          throw new TeamError('PARALLEL_LIMIT', `${running.length} task(s) are already active (${running.map(item => item.id).join(', ')}); maxParallelWorkers is ${effectiveMax}`)
        }
        if (this._roleActiveCount(state, roleId) >= this._roleQuota(config, roleId)) {
          throw new TeamError('ROLE_CAPACITY', `role ${roleId} already has ${this._roleActiveCount(state, roleId)} active step(s); its roleConcurrency is ${this._roleQuota(config, roleId)}`)
        }
        this._checkWriteAndResourceLocks(config, state, task)
        let parallelFallback = readiness.reason
        if (readiness.available && !task.worktree) {
          try {
            await this._ensureTaskWorktree(task, readiness)
          } catch (error) {
            if (running.length > 0) throw error
            effectiveMax = 1
            parallelFallback = error instanceof Error ? error.message : String(error)
          }
        }
        if (!task.worktree) effectiveMax = 1
        if (running.length >= effectiveMax) {
          throw new TeamError('ANOTHER_TASK_ACTIVE', `task ${running[0].id} is still ${running[0].status}; finish it before claiming ${taskId}`)
        }
        const attempt = task.failures + 1
        const workerName = sanitizeWorkerName(roleId, task.id, attempt)
        const resolvedModel = this._modelForStep(config, task, task.currentIndex)
        const leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
        task.active = {
          kind: 'work',
          token,
          index: task.currentIndex,
          role: roleId,
          attempt,
          workerName,
          startedAt: at,
          claimedAt: at,
          heartbeatAt: at,
          leaseExpiresAt,
          claimant: 'pm',
          worktreePath: task.worktree?.path ?? null,
          baseCommit: task.worktree?.baseCommit ?? readiness.head ?? null,
          model: resolvedModel,
        }
        task.status = 'active'
        task.updatedAt = at
        const instruction = await this._prepareWorkPacket(config, task)
        await this._saveState(config, state)
        await this._appendEvent({ event: 'claimed', taskId: task.id, role: roleId, stepIndex: task.currentIndex, attempt, workerName })
        return {
          kind: 'work',
          task_id: task.id,
          role: roleId,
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
          base_commit: task.active.baseCommit ?? null,
          parallel: {
            requested: readiness.requested,
            effective_max: effectiveMax,
            isolated: Boolean(task.worktree),
            ...(parallelFallback && readiness.requested > 1 ? { fallback: parallelFallback } : {}),
          },
        }
      }
      if (task.status === 'ready_delivery') {
        const anotherDelivery = state.tasks.find(item => item.id !== task.id && item.status === 'delivering')
        if (anotherDelivery) {
          throw new TeamError('ANOTHER_DELIVERY', `task ${anotherDelivery.id} is already being delivered; finish its report first`)
        }
        task.active = { kind: 'delivery', token, startedAt: at, workerName: '', claimant: 'pm' }
        task.status = 'delivering'
        task.updatedAt = at
        const handoffPath = path.join(this.dir, 'handoffs', task.id, 'delivery.context.md')
        await this._writeFileAtomic(handoffPath, taskHandoff(config, task))
        await this._saveState(config, state)
        await this._appendEvent({ event: 'delivery_claimed', taskId: task.id, role: 'pm' })
        return {
          kind: 'delivery',
          task_id: task.id,
          role: 'pm',
          token,
          handoff_path: path.relative(this.root, handoffPath),
          instruction: deliveryPacket(config, task, handoffPath),
        }
      }
      throw new TeamError('INVALID_STATE', `task ${taskId} is ${task.status}`)
    })
  }

  _nextPendingTask(state) {
    return this._sortedReadyPending(state)[0] ?? null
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

  _sortedReadyPending(state) {
    return this._sortedPending(state).filter(task => this._dependenciesSatisfied(task, state))
  }

  _roleQuota(config, roleId) {
    const configured = config.settings.roleConcurrency?.[roleId]
    return Number.isInteger(configured) && configured > 0
      ? Math.min(configured, config.settings.maxParallelWorkers)
      : config.settings.maxParallelWorkers
  }

  _roleActiveCount(state, roleId) {
    return state.tasks.filter(task => task.status === 'active'
      && task.active?.kind === 'work'
      && (task.active?.role ?? task.steps[task.currentIndex]) === roleId).length
  }

  _roleCandidate(config, state, roleId, readiness) {
    const running = state.tasks.filter(task => ['active', 'delivering'].includes(task.status))
    const effectiveMax = readiness.available ? readiness.effective : 1
    if (this._roleActiveCount(state, roleId) >= this._roleQuota(config, roleId)) {
      return { task: null, reason: 'role-capacity', effectiveMax }
    }
    if (running.length >= effectiveMax) {
      return { task: null, reason: 'capacity', effectiveMax }
    }
    const pending = this._sortedReadyPending(state)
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

  async roleWorkStatus(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return { initialized: false }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readJson(this.stateFile, () => makeDefaultState())
      validateState(state)
      const roleId = assertString(args.role, 'role', { max: 32 })
      const role = this._role(config, roleId)
      const blocking = state.tasks.find(task => ['active', 'delivering'].includes(task.status)) ?? null
      const readiness = await this._parallelReadiness(config, state)
      const candidate = this._roleCandidate(config, state, roleId, readiness)
      const next = candidate.task
      const nextRoleId = next ? next.steps[next.currentIndex] : null
      const chat = await this._readRoleChatUnsafe(roleId)
      return {
        initialized: true,
        role: roleId,
        wake_enabled: Boolean(role.wake?.enabled),
        every_minutes: role.wake?.every_minutes ?? DEFAULT_ROLE_WAKE_MINUTES,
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

  async roleWakeScan() {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return { initialized: false, roles: [] }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const state = await this._readJson(this.stateFile, () => makeDefaultState())
      validateState(state)
      const blocking = state.tasks.find(task => ['active', 'delivering'].includes(task.status)) ?? null
      const readiness = await this._parallelReadiness(config, state)
      const runningCount = state.tasks.filter(task => ['active', 'delivering'].includes(task.status)).length
      const roles = []
      for (const [roleId, role] of Object.entries(config.roles)) {
        if (!role.wake?.enabled) continue
        const chat = await this._readRoleChatUnsafe(roleId)
        const candidate = this._roleCandidate(config, state, roleId, readiness)
        roles.push({
          role: roleId,
          name: role.name,
          codename: role.codename ?? null,
          every_minutes: role.wake.every_minutes,
          chat_session_id: chat?.sessionId ?? null,
          actionable: Boolean(candidate.task),
          reason: candidate.reason,
          blocking_task_id: blocking?.id ?? null,
          next_task_id: candidate.task?.id ?? null,
          candidate_priority: candidate.task?.priority ?? null,
          candidate_created_at: candidate.task?.createdAt ?? null,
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
        roles,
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

  async _repoState() {
    try {
      const top = path.resolve(await this._git(['rev-parse', '--show-toplevel']))
      const root = path.resolve(this.root)
      const left = process.platform === 'win32' ? top.toLowerCase() : top
      const right = process.platform === 'win32' ? root.toLowerCase() : root
      if (left !== right) {
        return { supported: false, reason: 'the project root is not the git repository root' }
      }
      const head = await this._git(['rev-parse', 'HEAD'])
      const dirty = await this._git([
        'status', '--porcelain', '--untracked-files=normal', '--', '.', ':(exclude).super-team',
      ])
      return {
        supported: true,
        head,
        clean: dirty === '',
        ...(dirty ? { reason: `main worktree has uncommitted changes outside .super-team: ${stableOutput(dirty, 600)}` } : {}),
      }
    } catch (error) {
      return { supported: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  async _ensureWorktreeExclude() {
    const raw = await this._git(['rev-parse', '--git-common-dir'])
    const commonDir = path.isAbsolute(raw) ? raw : path.resolve(this.root, raw)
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

  _worktreeHolders(state, excludeTaskId = null) {
    return state.tasks.filter(task => task.id !== excludeTaskId
      && task.worktree
      && !task.worktree.integratedAt
      && ['active', 'delivering', 'ready_delivery', 'pending', 'needs_human'].includes(task.status))
  }

  _serialRoleBusy(state, config, excludeTaskId = null) {
    return state.tasks.some(task => task.id !== excludeTaskId
      && task.status === 'active'
      && task.active?.kind === 'work'
      && config.settings.serialRoles.includes(task.active.role ?? task.steps[task.currentIndex]))
  }

  _checkWriteAndResourceLocks(config, state, task) {
    const nextRole = task.steps[task.currentIndex]
    if (config.settings.serialRoles.includes(nextRole) && this._serialRoleBusy(state, config, task.id)) {
      throw new TeamError('RESOURCE_LOCKED', `role ${nextRole} is a serial resource; another task is already running a check/build/audit step`)
    }
    for (const holder of this._worktreeHolders(state, task.id)) {
      if (writeScopesConflict(task, holder)) {
        throw new TeamError(
          'WRITE_SCOPE_LOCKED',
          `write scopes of ${task.id} overlap with active task ${holder.id} (${holder.title}); finish or deliver that task first`,
        )
      }
    }
  }

  async _parallelReadiness(config, state) {
    const requested = config.settings.maxParallelWorkers ?? 1
    if (requested <= 1) return { requested, effective: 1, available: false, reason: 'maxParallelWorkers is 1' }
    if (!config.settings.integrationCommand?.trim()) {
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
    const repo = await this._repoState()
    if (!repo.supported) return { requested, effective: 1, available: false, reason: repo.reason }
    if (!repo.clean) return { requested, effective: 1, available: false, reason: repo.reason }
    return { requested, effective: requested, available: true, reason: null, head: repo.head }
  }

  async _ensureTaskWorktree(task, readiness) {
    if (task.worktree) {
      try {
        await fs.access(task.worktree.path)
        return task.worktree
      } catch {
        throw new TeamError('WORKTREE_MISSING', `task ${task.id} worktree is missing: ${task.worktree.path}`)
      }
    }
    if (!readiness.available) {
      throw new TeamError('WORKTREE_UNAVAILABLE', `worktree isolation is unavailable: ${readiness.reason ?? 'parallel workers are not ready'}`)
    }
    await this._ensureWorktreeExclude()
    const branch = `superteam-${task.id.toLowerCase()}-${randomUUID().slice(0, 8)}`
    const worktreePath = path.join(this.dir, 'worktrees', task.id)
    await fs.mkdir(path.dirname(worktreePath), { recursive: true })
    await this._git(['worktree', 'add', '-b', branch, worktreePath, readiness.head ?? 'HEAD'], { label: 'git worktree add' })
    task.worktree = {
      path: worktreePath,
      branch,
      baseCommit: readiness.head ?? null,
      projectRoot: this.root,
      createdAt: nowIso(),
    }
    return task.worktree
  }

  _integrationReworkTarget(task, index) {
    for (let i = index; i >= 0; i -= 1) {
      if (task.steps[i] === 'developer') return i
    }
    return index > 0 ? index - 1 : index
  }

  async _commitTaskWorktree(task) {
    const worktree = task.worktree
    await this._git(['add', '-A'], { cwd: worktree.path, label: 'git add task worktree' })
    const staged = await this._git(['status', '--porcelain'], { cwd: worktree.path })
    if (!staged) return false
    await this._git([
      '-c', 'user.name=Superteam',
      '-c', 'user.email=superteam@local',
      'commit', '--no-verify', '-m', `superteam: ${task.id} ${task.title}`,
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

  async _integrateTask(config, task) {
    const worktree = task.worktree
    if (!worktree) return null
    const mainBefore = await this._git(['rev-parse', 'HEAD'])
    const repoBefore = await this._repoState()
    if (!repoBefore.supported) {
      throw new TeamError('INTEGRATION_UNAVAILABLE', `cannot integrate ${task.id}: ${repoBefore.reason}`)
    }
    if (!repoBefore.clean) {
      throw new TeamError('INTEGRATION_MAIN_DIRTY', `cannot integrate ${task.id}: ${repoBefore.reason}`)
    }
    try {
      await this._commitTaskWorktree(task)
    } catch (error) {
      const wrapped = new TeamError('INTEGRATION_COMMIT_FAILED', `committing ${task.id} worktree failed: ${error instanceof Error ? error.message : String(error)}`)
      wrapped.details = { stage: 'commit', main_before: mainBefore }
      throw wrapped
    }
    const integrationId = randomUUID().slice(0, 8)
    const integrationBranch = `superteam-integration-${task.id.toLowerCase()}-${integrationId}`
    const integrationPath = path.join(this.dir, 'worktrees', `_integration-${task.id}-${integrationId}`)
    let created = false
    try {
      await this._ensureWorktreeExclude()
      await fs.mkdir(path.dirname(integrationPath), { recursive: true })
      await this._git(['worktree', 'add', '-b', integrationBranch, integrationPath, mainBefore], { label: 'git integration worktree add' })
      created = true
      try {
        await this._git(['merge', '--no-ff', '--no-edit', worktree.branch], {
          cwd: integrationPath,
          label: 'git merge task branch',
        })
      } catch (error) {
        const wrapped = new TeamError('INTEGRATION_CONFLICT', `merging ${task.id} (${worktree.branch}) into the current main line conflicted; the task branch was kept. ${error instanceof Error ? error.message : String(error)}`)
        wrapped.details = { stage: 'merge', main_before: mainBefore, merge_clean: false }
        throw wrapped
      }
      let regression
      try {
        regression = await this._runIntegrationCommand(config.settings.integrationCommand, integrationPath, config.settings.integrationTimeoutMs)
      } catch (error) {
        regression = { ok: false, output: error instanceof Error ? error.message : String(error) }
      }
      if (!regression.ok) {
        const wrapped = new TeamError('INTEGRATION_REGRESSION_FAILED', `integration regression failed for ${task.id} after merging ${worktree.branch}.`)
        wrapped.details = {
          stage: 'regression',
          main_before: mainBefore,
          merge_clean: true,
          output: stableOutput(regression.output, 6000),
        }
        throw wrapped
      }
      const mainNow = await this._git(['rev-parse', 'HEAD'])
      if (mainNow !== mainBefore) {
        throw new TeamError('INTEGRATION_MAIN_MOVED', `main HEAD moved from ${mainBefore} to ${mainNow} while integrating ${task.id}`)
      }
      const repoNow = await this._repoState()
      if (!repoNow.supported || !repoNow.clean) {
        throw new TeamError('INTEGRATION_MAIN_DIRTY', `cannot fast-forward ${task.id}: ${repoNow.reason ?? 'main worktree is not clean'}`)
      }
      try {
        await this._git(['merge', '--ff-only', integrationBranch], { label: 'git merge --ff-only integration' })
      } catch (error) {
        throw new TeamError('INTEGRATION_MAIN_DIRTY', `fast-forwarding the main line failed for ${task.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
      task.worktree.integratedAt = nowIso()
      task.worktree.integratedCommit = await this._git(['rev-parse', 'HEAD'])
      task.worktree.finalCommit = task.worktree.integratedCommit
      task.integration = {
        merged: true,
        strategy: 'serial-worktree-ff',
        base_commit: worktree.baseCommit ?? null,
        merge_commit: task.worktree.integratedCommit,
        command: config.settings.integrationCommand,
        output: stableOutput(regression.output, 6000),
        at: task.worktree.integratedAt,
      }
      return task.integration
    } finally {
      if (created) {
        try {
          await this._git(['worktree', 'remove', '--force', integrationPath], { label: 'git integration cleanup' })
        } catch {
          // A failed cleanup is observable by the leftover ignored directory, never a reason to alter the task state.
        }
        try {
          await this._git(['branch', '-D', integrationBranch], { label: 'git integration branch cleanup' })
        } catch {
          // The branch is already merged or was never created; leave it for manual inspection.
        }
      }
    }
  }

  async roleClaim(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const roleId = assertString(args.role, 'role', { max: 32 })
      const role = this._role(config, roleId)
      if (!role.assignable) throw new TeamError('ROLE_NOT_ASSIGNABLE', `role ${roleId} cannot execute task steps`)
      if (!role.wake?.enabled) {
        throw new TeamError('ROLE_WAKE_DISABLED', `role ${roleId} does not have autonomous wake enabled; the PM dispatches its workers`)
      }
      if (roleId === 'pm') throw new TeamError('ROLE_PROTECTED', 'the pm role does not claim work steps')
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this._readRoleChatUnsafe(roleId)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_ROLE_CHAT', `this session is not the direct chat for role ${roleId}`)
      }
      const busySeat = state.tasks.find(task => task.status === 'active'
        && task.active?.kind === 'work'
        && task.active?.claimant === 'role-seat'
        && task.active?.seatSessionId === sessionId)
      if (busySeat) {
        throw new TeamError('ROLE_SEAT_BUSY', `this seat is already executing ${busySeat.id}; finish that step before claiming another`)
      }
      const running = state.tasks.filter(task => ['active', 'delivering'].includes(task.status))
      const baseReadiness = await this._parallelReadiness(config, state)
      const readiness = args.useWorktree === false
        ? { ...baseReadiness, effective: 1, available: false, reason: 'this seat cannot switch to a task worktree' }
        : baseReadiness
      const candidate = this._roleCandidate(config, state, roleId, readiness)
      if (!candidate.task) {
        const blocking = running[0] ?? null
        const reason = candidate.reason === 'capacity' && blocking
          ? `task ${blocking.id} is still ${blocking.status}; no parallel slot is available for this seat`
          : 'there is no pending work step for your role that can run now'
        throw new TeamError('NO_ROLE_WORK', reason)
      }
      const task = candidate.task
      let effectiveMax = candidate.effectiveMax
      if (readiness.available && !task.worktree) {
        try {
          await this._ensureTaskWorktree(task, readiness)
        } catch (error) {
          if (running.length > 0) {
            throw new TeamError('WORKTREE_UNAVAILABLE', `cannot start parallel role work: ${error instanceof Error ? error.message : String(error)}`)
          }
          effectiveMax = 1
        }
      }
      if (!task.worktree) effectiveMax = 1
      if (running.length >= effectiveMax) {
        throw new TeamError('NO_ROLE_WORK', 'no parallel slot is available for this seat')
      }
      const token = randomUUID()
      const at = nowIso()
      const attempt = task.failures + 1
      const workerName = sanitizeWorkerName(roleId, task.id, attempt)
      const resolvedModel = this._modelForStep(config, task, task.currentIndex)
      const leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
      task.active = {
        kind: 'work',
        token,
        index: task.currentIndex,
        role: roleId,
        attempt,
        workerName,
        startedAt: at,
        claimedAt: at,
        heartbeatAt: at,
        leaseExpiresAt,
        claimant: 'role-seat',
        seatSessionId: sessionId,
        worktreePath: task.worktree?.path ?? null,
        baseCommit: task.worktree?.baseCommit ?? baseReadiness.head ?? null,
        model: resolvedModel,
      }
      task.status = 'active'
      task.updatedAt = at
      const instruction = `${await this._prepareWorkPacket(config, task)}\n\n【自主岗位执行】\n你是本岗位绑定席位的自主执行轮，不是 PM 派出的临时子代理。请直接按上面的任务目标、验收标准、职责范围和反馈完成当前步骤；不创建任务、不改步骤、不改优先级、不替 PM 交付。完成后必须调用 superteam_role_work(action="complete", task_id="${task.id}", token="${token}", outcome="done"|"changes"|"retry"|"blocked", summary=..., evidence=..., risks=..., memory_note=...)。summary/evidence 必须是你真实做过和验证过的内容；不要伪造测试结果。`
      await this._saveState(config, state)
      await this._appendEvent({ event: 'role_claimed', taskId: task.id, role: roleId, stepIndex: task.currentIndex, attempt, workerName })
      return {
        kind: 'work',
        claimed_by: 'role-seat',
        task_id: task.id,
        role: roleId,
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
        base_commit: task.active.baseCommit ?? null,
        parallel: {
          requested: baseReadiness.requested,
          effective_max: effectiveMax,
          isolated: Boolean(task.worktree),
          ...(baseReadiness.reason && baseReadiness.requested > 1 ? { fallback: baseReadiness.reason } : {}),
        },
      }
    })
  }

  async complete(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const activeTask = state.tasks.find(item => item.id === taskId)
      if (activeTask?.active?.kind === 'work' && activeTask.active?.claimant === 'role-seat') {
        throw new TeamError('ROLE_SEAT_ACTIVE', `task ${taskId} is being executed by its autonomous role seat; the seat must call superteam_role_work(action="complete"), not the PM`)
      }
      return this._completeUnsafe(config, state, args)
    })
  }

  async roleComplete(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const roleId = assertString(args.role, 'role', { max: 32 })
      this._role(config, roleId)
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this._readRoleChatUnsafe(roleId)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_ROLE_CHAT', `this session is not the direct chat for role ${roleId}`)
      }
      const taskId = assertString(args.task_id, 'task_id')
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status !== 'active' || task.active?.kind !== 'work'
        || task.active?.claimant !== 'role-seat' || task.active?.role !== roleId
        || task.active?.seatSessionId !== sessionId) {
        throw new TeamError('NOT_ROLE_SEAT_CLAIM', `task ${taskId} is not an active autonomous claim owned by this role seat`)
      }
      return this._completeUnsafe(config, state, args)
    })
  }

  async interruptRoleWork(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      if (args.sessionId) await this._requirePrimaryUnsafe(config, args)
      const roleId = assertString(args.role, 'role', { max: 32 })
      this._role(config, roleId)
      const reason = assertString(args.reason, 'reason', { required: false, max: 1000 })
      const task = state.tasks.find(item => item.status === 'active' && item.active?.kind === 'work' && item.active?.role === roleId)
      if (!task) {
        throw new TeamError('NO_ACTIVE_ROLE_WORK', `role ${roleId} has no active work step to interrupt`)
      }
      const active = task.active
      const at = nowIso()
      const stepIndex = active.index ?? task.currentIndex
      const stepRole = task.steps[stepIndex] ?? roleId
      task.interruptions = [
        ...(task.interruptions ?? []),
        {
          at,
          role: roleId,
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
        question: `用户强制拉会，中断了「${roleId}」当前步骤 ${stepIndex + 1}/${task.steps.length}。该步骤没有算完成；会后用 superteam_resume 决定重试，或继续挂起/由用户决定取消。`,
        options: ['重试当前步骤', '暂停任务'],
        askedAt: at,
        resumeStatus: 'pending',
        interrupted: true,
      }
      task.active = null
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({
        event: 'role_work_interrupted',
        taskId: task.id,
        role: roleId,
        stepIndex,
        workerName: active.workerName ?? null,
        claimant: active.claimant ?? 'pm',
      })
      return {
        interrupted: true,
        task_id: task.id,
        role: roleId,
        status: task.status,
        gate: task.gate,
        active: {
          kind: 'work',
          role: roleId,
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
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step`)
      }
      const roleId = task.active.role ?? task.steps[task.currentIndex]
      const role = config.roles[roleId]
      return {
        task_id: task.id,
        title: task.title,
        role: roleId,
        role_name: role?.name ?? roleId,
        claimant: task.active.claimant ?? 'pm',
        worker_name: task.active.workerName ?? null,
        worker_session_id: task.active.workerSessionId ?? null,
        seat_session_id: task.active.seatSessionId ?? null,
        worktree_path: task.worktree?.path ?? null,
        worktree_branch: task.worktree?.branch ?? null,
        base_commit: task.active.baseCommit ?? task.worktree?.baseCommit ?? null,
        model: task.active.model ?? this._modelForStep(config, task, task.currentIndex),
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
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step to requeue`)
      }
      const roleId = task.active.role ?? task.steps[task.currentIndex]
      const at = nowIso()
      task.active = null
      task.failures += 1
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
        task.failures += 1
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
      const memoryNote = assertString(args.memory_note, 'memory_note', { required: false, max: MAX_MEMORY_NOTE_CHARS })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status !== 'active' || task.active?.kind !== 'work') {
        throw new TeamError('TASK_NOT_ACTIVE', `task ${taskId} has no active work step to complete`)
      }
      if (task.active.token !== token) throw new TeamError('TOKEN_MISMATCH', 'the claim token does not match the active step')
      const roleId = task.steps[task.currentIndex]
      const at = nowIso()
      const index = task.currentIndex
      if (outcome === 'done'
        && index === task.steps.length - 1
        && task.worktree
        && !task.worktree.integratedAt) {
        const otherSerial = state.tasks.find(item => item.id !== task.id
          && item.status === 'active'
          && item.active?.kind === 'work'
          && config.settings.serialRoles.includes(item.active.role ?? item.steps[item.currentIndex]))
        if (otherSerial) {
          throw new TeamError(
            'RESOURCE_LOCKED',
            `integration regression for ${task.id} must wait until active serial step ${otherSerial.id} (${otherSerial.active?.role ?? otherSerial.steps[otherSerial.currentIndex]}) finishes; keep this worker result and retry superteam_complete afterwards`,
          )
        }
      }
      const historyEntry = {
        at,
        index,
        role: roleId,
        outcome,
        summary,
        evidence,
        risks,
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
      let memoryRecorded = false
      if (memoryNote) memoryRecorded = await this._appendMemory(roleId, memoryNote, taskId)
      let nextStatus = task.status
      let nextIndex = index
      let gate = null
      if (outcome === 'done') {
        const result = { outcome: 'done', role: roleId, summary, evidence, risks, at }
        task.results[String(index)] = result
        if (index + 1 < task.steps.length) {
          nextIndex = index + 1
          nextStatus = 'pending'
        } else {
          nextStatus = 'ready_delivery'
        }
      } else if (outcome === 'changes') {
        task.failures += 1
        let target = index
        for (let i = index - 1; i >= 0; i--) {
          if (task.steps[i] === 'developer') {
            target = i
            break
          }
        }
        if (target === index && index > 0) target = index - 1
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
        task.failures += 1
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
      if (outcome === 'done' && nextStatus === 'ready_delivery' && task.worktree && !task.worktree.integratedAt) {
        try {
          integration = await this._integrateTask(config, task)
        } catch (error) {
          const code = error instanceof TeamError ? error.code : 'INTEGRATION_FAILED'
          const details = error instanceof TeamError && error.details ? error.details : {}
          integrationFailure = {
            at,
            code,
            message: error instanceof Error ? error.message : String(error),
            stage: details.stage ?? 'integration',
            output: details.output ?? null,
            main_before: details.main_before ?? null,
            branch: task.worktree.branch,
            worktree_path: task.worktree.path,
          }
          task.integrationFailures = [...(task.integrationFailures ?? []), integrationFailure]
          const target = this._integrationReworkTarget(task, index)
          integrationReworkTarget = target
          nextIndex = target
          clearResultsFrom(task, target)
          if (code === 'INTEGRATION_REGRESSION_FAILED' && details.merge_clean && details.main_before) {
            try {
              await this._git(['merge', '--no-edit', details.main_before], {
                cwd: task.worktree.path,
                label: 'sync main into task branch',
              })
            } catch (syncError) {
              try {
                await this._git(['merge', '--abort'], { cwd: task.worktree.path, label: 'abort main sync' })
              } catch {
                // The worker will see the conflicted worktree and the integration feedback.
              }
              integrationFailure.sync_error = syncError instanceof Error ? syncError.message : String(syncError)
            }
          }
          task.feedback.push({
            at,
            fromRole: 'integrator',
            toRole: task.steps[target],
            kind: 'integration',
            summary: `自动集成失败（${code}）：${error instanceof Error ? error.message : String(error)}`,
            evidence: stableOutput(details.output ?? error instanceof Error ? error.message : String(error), 3000),
          })
          task.failures += 1
          const environmentFailure = [
            'INTEGRATION_CONFLICT',
            'INTEGRATION_MAIN_DIRTY',
            'INTEGRATION_MAIN_MOVED',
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
      task.gate = gate
      task.active = null
      task.updatedAt = at
      if (nextStatus === 'ready_delivery') task.failures = 0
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
        stepIndex: index,
        outcome,
        nextStatus,
        nextIndex,
        failures: task.failures,
        integration,
        integration_failure: integrationFailure,
        integration_rework_target: integrationReworkTarget,
      })
      return {
        task_id: task.id,
        status: task.status,
        current_role: task.status === 'ready_delivery' ? 'pm' : task.steps[task.currentIndex],
        current_step_index: task.currentIndex,
        failures: task.failures,
        max_failures: config.settings.maxFailures,
        memory_recorded: memoryRecorded,
        needs_human: task.status === 'needs_human',
        gate: task.gate,
        integration,
        integration_failure: integrationFailure,
        integration_rework_target: integrationReworkTarget,
      }
  }

  async deliver(args = {}) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const taskId = assertString(args.task_id, 'task_id')
      const token = assertString(args.token, 'token')
      const report = assertString(args.report, 'report', { max: 30000 })
      const memoryNote = assertString(args.memory_note, 'memory_note', { required: false, max: MAX_MEMORY_NOTE_CHARS })
      const task = state.tasks.find(item => item.id === taskId)
      if (!task) throw new TeamError('TASK_NOT_FOUND', `no task ${taskId}`)
      if (task.status !== 'delivering' || task.active?.kind !== 'delivery') {
        throw new TeamError('TASK_NOT_DELIVERING', `task ${taskId} is not claimed for delivery`)
      }
      if (task.active.token !== token) throw new TeamError('TOKEN_MISMATCH', 'the delivery token does not match')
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
      const pmMemoryRecorded = memoryNote ? await this._appendMemory('pm', memoryNote, taskId) : false
      task.status = 'delivered'
      task.active = null
      task.deliveredAt = at
      task.deliveryPath = relativePath.split(path.sep).join('/')
      task.updatedAt = at
      task.history.push({ at, index: null, role: 'pm', outcome: 'delivered', summary: report, evidence: task.deliveryPath, risks: '' })
      await this._saveState(config, state)
      await this._appendEvent({ event: 'delivered', taskId: task.id, role: 'pm', deliveryPath: task.deliveryPath })
      return {
        delivered: true,
        task_id: task.id,
        delivered_at: at,
        delivery_path: task.deliveryPath,
        pm_memory_recorded: pmMemoryRecorded,
        hint: 'Send the delivery report to the user now. Then call superteam_status to see whether another task is ready.',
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
      if (['active', 'delivering'].includes(task.status)) {
        throw new TeamError('ACTIVE_STEP', 'a step is currently active; record the worker blocker with superteam_complete(outcome="blocked") instead')
      }
      if (task.status === 'delivered') throw new TeamError('TASK_ALREADY_DELIVERED', `task ${taskId} was already delivered`)
      const at = nowIso()
      const resumeStatus = task.status === 'needs_human' && task.gate?.resumeStatus
        ? task.gate.resumeStatus
        : task.status === 'ready_delivery' ? 'ready_delivery' : 'pending'
      task.status = 'needs_human'
      task.gate = { question, options, askedAt: at, resumeStatus }
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({ event: 'escalated', taskId: task.id, role: 'pm', question })
      return { task_id: task.id, status: 'needs_human', gate: task.gate }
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
      if (task.status !== 'needs_human') throw new TeamError('TASK_NOT_WAITING_FOR_HUMAN', `task ${taskId} is ${task.status}, not needs_human`)
      const at = nowIso()
      const gate = task.gate ?? { question: '', resumeStatus: 'pending' }
      task.decisions.push({ at, question: gate.question, answer })
      task.status = gate.resumeStatus === 'ready_delivery' ? 'ready_delivery' : 'pending'
      task.gate = null
      task.failures = 0
      task.updatedAt = at
      await this._saveState(config, state)
      await this._appendEvent({ event: 'resumed', taskId: task.id, role: 'pm', status: task.status })
      return {
        task_id: task.id,
        status: task.status,
        current_role: task.status === 'ready_delivery' ? 'pm' : task.steps[task.currentIndex],
        note: 'Call superteam_status and continue the team loop.',
      }
    })
  }

  async memory(args = {}) {
    return this._lock(async () => {
      const { config } = await this._initUnsafe()
      await this._requirePrimaryUnsafe(config, args)
      const roleId = assertString(args.role, 'role')
      this._role(config, roleId)
      const action = args.action
      if (!['read', 'search', 'append', 'replace'].includes(action)) {
        throw new TeamError('INVALID_ARGS', 'action must be read, search, append, or replace')
      }
      const file = this._memoryFile(roleId)
      if (action === 'read') {
        const content = await this._readMemory(roleId)
        const full = args.full === true
        const requestedLimit = Number.isInteger(args.max_chars) && args.max_chars > 0 ? args.max_chars : DEFAULT_MEMORY_EXCERPT_CHARS
        const limit = full ? content.length : Math.min(requestedLimit, MAX_MEMORY_READ_CHARS)
        const excerpt = full ? { text: content, truncated: false } : tailText(content, limit)
        return { role: roleId, chars: countChars(content), max_chars: full ? null : limit, truncated: excerpt.truncated, content: excerpt.text }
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
        const content = await this._readMemory(roleId)
        const result = searchMemoryLines(content, query, maxResults, maxChars)
        return {
          role: roleId,
          chars: countChars(content),
          query,
          max_chars: maxChars,
          max_results: maxResults,
          ...result,
        }
      }
      const content = assertString(args.content, 'content', { max: action === 'replace' ? MAX_MEMORY_REPLACE_CHARS : MAX_MEMORY_NOTE_CHARS })
      if (action === 'append') {
        const recorded = await this._appendMemory(roleId, content)
        if (!recorded) throw new TeamError('EMPTY_MEMORY', 'nothing to append (content was empty or "none")')
        const text = await this._readMemory(roleId)
        return { role: roleId, action: 'append', appended: true, chars: countChars(text) }
      }
      const role = this._role(config, roleId)
      const next = `${memoryHeader(roleId, role)}${content}\n`
      await this._writeFileAtomic(file, next)
      return { role: roleId, action: 'replace', replaced: true, chars: countChars(next) }
    })
  }

  _roleChatFile(roleId) {
    return path.join(this.rolesDir, roleId, 'chat.json')
  }

  async _readRoleChatUnsafe(roleId) {
    const raw = await this._readJson(this._roleChatFile(roleId), () => null)
    if (raw === null) return null
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.schemaVersion !== 1
      || raw.role !== roleId || typeof raw.sessionId !== 'string' || !raw.sessionId.trim()) {
      throw new TeamError('ROLE_CHAT_INVALID', `.super-team/roles/${roleId}/chat.json is malformed`)
    }
    return {
      schemaVersion: 1,
      role: roleId,
      sessionId: raw.sessionId.trim(),
      title: typeof raw.title === 'string' ? raw.title.trim() : '',
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    }
  }

  _roleChatTitle(role, config) {
    const person = role.codename ? `${role.codename}（${role.name}）` : role.name
    return `${person} · ${config.project.name}`.slice(0, 80)
  }

  _publicRoleChat(config, roleId, chat) {
    if (!chat) return null
    const role = config.roles[roleId]
    if (!role) return null
    return {
      role: roleId,
      role_name: role.name,
      role_codename: role.codename ?? null,
      display_name: role.codename || role.name,
      project_name: config.project.name,
      session_id: chat.sessionId,
      title: this._roleChatTitle(role, config),
      created_at: chat.createdAt,
      updated_at: chat.updatedAt,
    }
  }

  _roleInboxFile(roleId) {
    return path.join(this.rolesDir, roleId, 'inbox.json')
  }

  async _readRoleInboxUnsafe(roleId) {
    const raw = await this._readJson(this._roleInboxFile(roleId), () => null)
    if (raw === null) return { schemaVersion: 1, role: roleId, messages: [] }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.schemaVersion !== 1
      || raw.role !== roleId || !Array.isArray(raw.messages)) {
      throw new TeamError('ROLE_INBOX_INVALID', `.super-team/roles/${roleId}/inbox.json is malformed`)
    }
    for (const message of raw.messages) {
      if (!message || typeof message !== 'object' || typeof message.id !== 'string' || !message.id.trim()
        || typeof message.content !== 'string' || !message.content.trim()) {
        throw new TeamError('ROLE_INBOX_INVALID', `.super-team/roles/${roleId}/inbox.json has a malformed message`)
      }
    }
    return raw
  }

  _publicRoleInboxMessage(message) {
    return {
      id: message.id,
      from: 'user',
      content: message.content,
      created_at: message.createdAt ?? null,
      read_at: message.readAt ?? null,
    }
  }

  _roleWorkActivity(config, state, roleId) {
    const activity = this._roleActivity(state, roleId, 3)
    const wake = config.roles[roleId]?.wake ?? { enabled: false, every_minutes: DEFAULT_ROLE_WAKE_MINUTES }
    return {
      status: activity.status,
      working: activity.status === 'working',
      wake_enabled: wake.enabled,
      current_tasks: activity.current_tasks.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        current_role: task.current_role,
        active_worker: task.active_worker,
      })),
    }
  }

  async getRoleChat(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const roleId = assertString(args.role, 'role', { max: 32 })
      this._role(config, roleId)
      const chat = await this._readRoleChatUnsafe(roleId)
      const inbox = await this._readRoleInboxUnsafe(roleId)
      const state = await this._readJson(this.stateFile, () => makeDefaultState())
      validateState(state)
      return {
        role: roleId,
        role_name: config.roles[roleId].name,
        role_codename: config.roles[roleId].codename ?? null,
        project_name: config.project.name,
        chat: this._publicRoleChat(config, roleId, chat),
        pending_message_count: inbox.messages.filter((message) => !message.readAt).length,
        activity: this._roleWorkActivity(config, state, roleId),
      }
    })
  }

  async bindRoleChat(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const roleId = assertString(args.role, 'role', { max: 32 })
      const role = this._role(config, roleId)
      if (roleId === 'pm') {
        throw new TeamError('ROLE_CHAT_PM', 'the pm role uses the project headquarters session; choose a specialist role for a direct chat')
      }
      const state = await this._readJson(this.stateFile, () => makeDefaultState())
      validateState(state)
      if (this._roleActivity(state, roleId, 1).status === 'working') {
        throw new TeamError('ROLE_CHAT_BUSY', `role ${roleId} is working right now; leave a message or use the safe interrupt flow before opening a direct chat`)
      }
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      for (const otherId of Object.keys(config.roles)) {
        if (otherId === roleId) continue
        const otherChat = await this._readRoleChatUnsafe(otherId)
        if (otherChat?.sessionId === sessionId) {
          throw new TeamError('SESSION_ALREADY_BOUND', `this session is already bound to role ${otherId}`)
        }
      }
      const existing = await this._readRoleChatUnsafe(roleId)
      if (existing && existing.sessionId !== sessionId && args.replace !== true) {
        throw new TeamError('ROLE_CHAT_EXISTS', `role ${roleId} already has a direct chat session: ${existing.sessionId} (${existing.title})`)
      }
      const now = nowIso()
      const chat = {
        schemaVersion: 1,
        role: roleId,
        sessionId,
        title: this._roleChatTitle(role, config),
        createdAt: existing?.sessionId === sessionId ? existing.createdAt ?? now : now,
        updatedAt: now,
      }
      await this._writeJson(this._roleChatFile(roleId), chat)
      await this._appendEvent({
        event: 'role_chat_bound',
        role: roleId,
        chatRole: roleId,
        sessionId,
        replaced: Boolean(existing && existing.sessionId !== sessionId),
      })
      return {
        role: roleId,
        role_name: role.name,
        role_codename: role.codename ?? null,
        project_name: config.project.name,
        chat: this._publicRoleChat(config, roleId, chat),
        created: !existing,
        replaced: Boolean(existing && existing.sessionId !== sessionId),
      }
    })
  }

  async getRoleChatBySession(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) return null
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      for (const roleId of Object.keys(config.roles)) {
        const chat = await this._readRoleChatUnsafe(roleId)
        if (chat?.sessionId === sessionId) return this._publicRoleChat(config, roleId, chat)
      }
      return null
    })
  }

  async appendRoleChatMemory(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const roleId = assertString(args.role, 'role', { max: 32 })
      this._role(config, roleId)
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this._readRoleChatUnsafe(roleId)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_ROLE_CHAT', `this session is not the direct chat for role ${roleId}`)
      }
      const content = assertString(args.content, 'content', { max: MAX_MEMORY_NOTE_CHARS })
      const recorded = await this._appendMemory(roleId, content)
      if (!recorded) throw new TeamError('EMPTY_MEMORY', 'nothing to append (content was empty or "none")')
      const text = await this._readMemory(roleId)
      await this._appendEvent({
        event: 'role_chat_memory_appended',
        role: roleId,
        chatRole: roleId,
        sessionId,
        chars: countChars(text),
      })
      return { role: roleId, action: 'remember', appended: true, chars: countChars(text) }
    })
  }

  async addRoleChatMessage(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const roleId = assertString(args.role, 'role', { max: 32 })
      this._role(config, roleId)
      if (roleId === 'pm') {
        throw new TeamError('ROLE_CHAT_PM', 'the pm role uses the project headquarters session; messages for the PM belong in that session')
      }
      const content = assertString(args.content, 'content', { max: MAX_ROLE_CHAT_MESSAGE_CHARS })
      const inbox = await this._readRoleInboxUnsafe(roleId)
      const message = {
        id: randomUUID(),
        from: 'user',
        content,
        createdAt: nowIso(),
        readAt: null,
      }
      inbox.messages.push(message)
      await this._writeJson(this._roleInboxFile(roleId), inbox)
      await this._appendEvent({
        event: 'role_chat_message_left',
        role: roleId,
        chatRole: roleId,
        messageId: message.id,
        chars: countChars(content),
      })
      return {
        role: roleId,
        message: this._publicRoleInboxMessage(message),
        pending_message_count: inbox.messages.filter((item) => !item.readAt).length,
      }
    })
  }

  async consumeRoleChatMessages(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        throw new TeamError('NOT_INITIALIZED', 'this workspace has no team ledger yet')
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const roleId = assertString(args.role, 'role', { max: 32 })
      this._role(config, roleId)
      const sessionId = assertString(args.sessionId, 'sessionId', { max: 200 })
      const chat = await this._readRoleChatUnsafe(roleId)
      if (!chat || chat.sessionId !== sessionId) {
        throw new TeamError('NOT_ROLE_CHAT', `this session is not the direct chat for role ${roleId}`)
      }
      const inbox = await this._readRoleInboxUnsafe(roleId)
      const unread = inbox.messages.filter((message) => !message.readAt)
      if (unread.length === 0) return { role: roleId, items: [], count: 0 }
      const at = nowIso()
      for (const message of unread) message.readAt = at
      await this._writeJson(this._roleInboxFile(roleId), inbox)
      await this._appendEvent({
        event: 'role_chat_messages_read',
        role: roleId,
        chatRole: roleId,
        sessionId,
        count: unread.length,
      })
      return {
        role: roleId,
        items: unread.map((message) => this._publicRoleInboxMessage(message)),
        count: unread.length,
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
      await this._requirePrimaryUnsafe(config, args)
      const action = args.action
      if (!['list', 'set', 'delete'].includes(action)) {
        throw new TeamError('INVALID_ARGS', 'action must be list, set, or delete')
      }
      if (action === 'list') {
        return {
          action: 'list',
          default_steps: [...config.settings.defaultSteps],
          roles: Object.entries(config.roles).map(([roleId, role]) => ({
            role: roleId,
            name: role.name,
            codename: role.codename ?? null,
            assignable: role.assignable,
            charter: role.charter,
            model: role.model ?? null,
            wake: { ...role.wake },
          })),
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
        const referencingTasks = state.tasks.filter(task => task.status !== 'delivered' && task.steps.includes(roleId))
        if (referencingTasks.length > 0) {
          throw new TeamError('ROLE_IN_USE', `cannot delete ${roleId}; undelivered tasks reference this role in their steps: ${referencingTasks.map(task => task.id).join(', ')}`)
        }
        delete config.roles[roleId]
        const defaultSteps = config.settings.defaultSteps.filter(id => config.roles[id]?.assignable)
        config.settings.defaultSteps = defaultSteps.length > 0 ? defaultSteps : remainingAssignable.slice(0, MAX_STEPS)
        await this._writeJson(this.configFile, config)
        await this._writeBoard(config, state)
        await this._appendEvent({ event: 'role_deleted', role: 'pm', deletedRole: roleId })
        return { action: 'delete', role: roleId, default_steps: [...config.settings.defaultSteps] }
      }
      const name = args.name !== undefined
        ? assertString(args.name, 'name', { max: 100 })
        : (existing?.name ?? roleId)
      const charter = args.charter !== undefined
        ? assertString(args.charter, 'charter', { max: 8000 })
        : (existing?.charter ?? '执行分配给该岗位的工作。')
      const assignable = args.assignable !== undefined
        ? Boolean(args.assignable)
        : (existing?.assignable ?? roleId !== 'pm')
      if (roleId === 'pm' && assignable) {
        throw new TeamError('INVALID_ARGS', 'the pm role is the dispatcher and must not be assignable')
      }
      let model = existing?.model ?? null
      if (args.clear_model === true) {
        model = null
      } else if (args.model !== undefined) {
        model = normalizeRoleModel(args.model, roleId)
      }
      let codename = existing?.codename ?? null
      if (args.codename !== undefined) {
        if (args.codename !== null && typeof args.codename !== 'string') {
          throw new TeamError('INVALID_ARGS', 'codename must be a string when supplied')
        }
        const requested = typeof args.codename === 'string' ? args.codename.trim() : ''
        if (requested) {
          if (requested.length > MAX_CODENAME_CHARS) {
            throw new TeamError('INVALID_ARGS', `codename is longer than ${MAX_CODENAME_CHARS} characters`)
          }
          if (codenamesInUse(config.roles, roleId).has(requested)) {
            throw new TeamError('CODENAME_IN_USE', `codename ${JSON.stringify(requested)} is already used by another role in this project`)
          }
          codename = requested
        } else {
          codename = null
        }
      }
      if (!codename) codename = generateRoleCodename(codenamesInUse(config.roles, roleId))
      let wake = existing?.wake ?? { enabled: false, every_minutes: DEFAULT_ROLE_WAKE_MINUTES }
      if (args.wake !== undefined) {
        wake = normalizeRoleWake(args.wake, roleId)
      } else if (args.wake_enabled !== undefined || args.wake_every_minutes !== undefined) {
        wake = normalizeRoleWake({
          ...wake,
          ...(args.wake_enabled === undefined ? {} : { enabled: args.wake_enabled }),
          ...(args.wake_every_minutes === undefined ? {} : { every_minutes: args.wake_every_minutes }),
        }, roleId)
      }
      if (roleId === 'pm' && wake.enabled) {
        throw new TeamError('ROLE_WAKE_PM', 'the pm role uses the project tick/watch instead of per-role autonomous wake')
      }
      if (wake.enabled && !(await this._readRoleChatUnsafe(roleId))) {
        throw new TeamError('ROLE_CHAT_REQUIRED', `open the direct chat for role ${roleId} once before enabling its autonomous wake`)
      }
      const remainingAssignable = Object.entries(config.roles)
        .filter(([id, role]) => id !== roleId && role.assignable)
        .map(([id]) => id)
      if (!assignable && remainingAssignable.length === 0) {
        throw new TeamError('LAST_ASSIGNABLE_ROLE', `cannot disable ${roleId}; at least one assignable role must remain`)
      }
      if (existing?.assignable && !assignable) {
        const referencingTasks = state.tasks.filter(task => task.status !== 'delivered' && task.steps.includes(roleId))
        if (referencingTasks.length > 0) {
          throw new TeamError('ROLE_IN_USE', `cannot disable ${roleId}; undelivered tasks reference this role in their steps: ${referencingTasks.map(task => task.id).join(', ')}`)
        }
      }
      config.roles[roleId] = { name, assignable, charter, model, codename, wake }
      const defaultSteps = config.settings.defaultSteps.filter(id => config.roles[id]?.assignable)
      config.settings.defaultSteps = defaultSteps.length > 0 ? defaultSteps : remainingAssignable.slice(0, MAX_STEPS)
      await this._ensureRoles(config)
      await this._writeJson(this.configFile, config)
      const existingChat = await this._readRoleChatUnsafe(roleId)
      let chatTitleUpdated = false
      if (existingChat) {
        const title = this._roleChatTitle(config.roles[roleId], config)
        if (existingChat.title !== title) {
          existingChat.title = title
          existingChat.updatedAt = nowIso()
          await this._writeJson(this._roleChatFile(roleId), existingChat)
          chatTitleUpdated = true
        }
      }
      await this._writeBoard(config, state)
      await this._appendEvent({
        event: 'role_configured',
        role: 'pm',
        configuredRole: roleId,
        name,
        assignable,
        model,
      })
      return {
        action: 'set',
        role: roleId,
        role_config: { name, assignable, charter, model, codename, wake },
        chat_title_updated: chatTitleUpdated,
        default_steps: [...config.settings.defaultSteps],
        note: 'The role configuration applies to later claims and future workers; a worker already running keeps its current model.',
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
      if (args.serial_roles !== undefined) {
        if (!Array.isArray(args.serial_roles) || args.serial_roles.some(roleId => typeof roleId !== 'string')) {
          throw new TeamError('INVALID_ARGS', 'serial_roles must be an array of role ids')
        }
        const serialRoles = [...new Set(args.serial_roles.map(roleId => roleId.trim()).filter(Boolean))]
        for (const roleId of serialRoles) {
          const role = this._role(config, roleId)
          if (!role.assignable) throw new TeamError('ROLE_NOT_ASSIGNABLE', `role ${roleId} cannot be a serial resource role`)
        }
        next.serialRoles = serialRoles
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
      if (next.maxParallelWorkers > 1 && !next.integrationCommand.trim()) {
        throw new TeamError('INTEGRATION_COMMAND_REQUIRED', 'max_parallel_workers > 1 requires an integration_command so every parallel task is merged and regression-tested serially')
      }
      config.settings = next
      await this._writeJson(this.configFile, config)
      await this._writeBoard(config, state)
      await this._appendEvent({
        event: 'team_settings_configured',
        role: 'pm',
        maxParallelWorkers: next.maxParallelWorkers,
        integrationCommand: next.integrationCommand,
        serialRoles: next.serialRoles,
      })
      const parallel = await this._parallelReadiness(config, state)
      return {
        settings: {
          maxParallelWorkers: next.maxParallelWorkers,
          integrationCommand: next.integrationCommand,
          integrationTimeoutMs: next.integrationTimeoutMs,
          serialRoles: [...next.serialRoles],
          roleConcurrency: { ...next.roleConcurrency },
          lockLeaseMinutes: next.lockLeaseMinutes,
        },
        parallel: {
          requested: parallel.requested,
          effective_max: parallel.effective,
          available: parallel.available,
          ...(parallel.reason ? { reason: parallel.reason } : {}),
        },
        note: 'Parallel work trees and integration apply to claims made after the setting is saved. Existing shared-workspace tasks must finish before new parallel work starts.',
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
        tasks: state.tasks,
      })
      const useCodenames = codenamesInUse(plan.next_roles)
      for (const role of Object.values(plan.next_roles)) {
        if (typeof role.codename === 'string' && role.codename.trim()) {
          role.codename = role.codename.trim()
          continue
        }
        role.codename = generateRoleCodename(useCodenames)
        useCodenames.add(role.codename)
      }
      const nextConfig = normalizeConfig({
        ...config,
        roles: plan.next_roles,
        settings: {
          ...config.settings,
          defaultSteps: plan.next_default_steps,
        },
      }, config.project.name)
      await this._ensureRoles(nextConfig)
      await this._writeJson(this.configFile, nextConfig)
      await this._writeBoard(nextConfig, state)
      await this._appendEvent({
        event: 'team_template_applied',
        role: 'pm',
        templateId: template.id,
        templateName: template.name,
        mode: plan.mode,
        rolesAdded: plan.roles_added,
        rolesUpdated: plan.roles_updated,
        rolesRemoved: plan.roles_removed,
        rolesKept: plan.roles_kept,
        assignmentWarnings: plan.assignment_warnings,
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
      const role = this._role(config, roleId)
      const model = task.active.model ?? this._modelForStep(config, task, task.currentIndex)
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
      const at = nowIso()
      task.active.dispatchedAt = at
      task.active.heartbeatAt = at
      task.active.leaseExpiresAt = new Date(Date.parse(at) + config.settings.lockLeaseMinutes * 60000).toISOString()
      if (workerSessionId) task.active.workerSessionId = workerSessionId
      task.updatedAt = at
      await this._saveState(config, state)
      return {
        task_id: task.id,
        worker_name: workerName,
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
    if (task.status === 'delivered') currentRole = null
    return {
      id: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      steps: [...task.steps],
      current_index: task.currentIndex,
      current_role: currentRole,
      failures: task.failures,
      created_at: task.createdAt,
      updated_at: task.updatedAt,
      delivered_at: task.deliveredAt ?? null,
      active_worker: activeWork || activeDelivery ? {
        name: active.workerName || null,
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

  _roleActivity(state, roleId, recentLimit = 10) {
    const tasks = state.tasks
      .filter(task => roleId === 'pm' || task.steps.includes(roleId) || task.history?.some(entry => entry.role === roleId))
      .map(task => this._roleTaskSummary(task))
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')) || a.id.localeCompare(b.id))
    const currentTasks = tasks.filter(task => task.active_worker && task.current_role === roleId)
    const waiting = tasks.some(task => task.status !== 'delivered' && task.current_role === roleId)
    return {
      status: currentTasks.length > 0 ? 'working' : waiting ? 'waiting' : 'idle',
      task_count: tasks.length,
      open_task_count: tasks.filter(task => task.status !== 'delivered').length,
      current_tasks: currentTasks,
      recent_tasks: tasks.slice(0, recentLimit),
      last_activity_at: tasks[0]?.updated_at ?? null,
    }
  }

  async roleDetail(args = {}) {
    return this._lock(async () => {
      if (!(await fileExists(this.configFile))) {
        return { initialized: false, workspace: this.root, ledger: TEAM_DIR }
      }
      const rawConfig = await this._readJson(this.configFile, () => null)
      const config = normalizeConfig(rawConfig, path.basename(this.root))
      const roleId = assertString(args.role, 'role', { max: 32 })
      const role = this._role(config, roleId)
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
      const state = await this._readJson(this.stateFile, () => makeDefaultState())
      validateState(state)
      const records = []
      for (const task of state.tasks) {
        for (const [historyIndex, entry] of (task.history ?? []).entries()) {
          if (entry.role !== roleId) continue
          records.push({
            id: `${task.id}:${historyIndex}`,
            task_id: task.id,
            task_title: task.title,
            task_status: task.status,
            at: entry.at ?? null,
            step_index: entry.index,
            role: entry.role,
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
      const memory = await this._readMemory(roleId)
      let memoryEnd = Math.min(memory.length, memoryOffset + memoryLimit)
      // Keep a Unicode surrogate pair together even when the page boundary cuts through it.
      if (/[\uD800-\uDBFF]/.test(memory.charAt(memoryEnd - 1)) && /[\uDC00-\uDFFF]/.test(memory.charAt(memoryEnd))) memoryEnd += 1
      const content = memory.slice(memoryOffset, memoryEnd)
      return {
        initialized: true,
        workspace: this.root,
        role: { role: roleId, ...role, model: role.model ?? null },
        activity: this._roleActivity(state, roleId),
        records: {
          items: records.slice(recordsOffset, recordsOffset + recordsLimit).map(({ history_index, ...record }) => record),
          total: records.length,
          offset: recordsOffset,
          limit: recordsLimit,
          has_more: recordsOffset + recordsLimit < records.length,
        },
        memory: {
          content,
          chars: memory.length,
          offset: memoryOffset,
          limit: memoryLimit,
          has_more: memoryOffset + content.length < memory.length,
        },
      }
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
      const state = await this._readJson(this.stateFile, () => makeDefaultState())
      validateState(state)
      const office = await this._readOfficeUnsafe()
      const pmSessionId = office?.pmSessionId ?? null
      const isPrimaryPm = Boolean(sessionId && pmSessionId && pmSessionId === sessionId)
      const roles = Object.entries(config.roles).map(([roleId, role]) => ({
        role: roleId,
        name: role.name,
        codename: role.codename ?? null,
        assignable: role.assignable,
        charter: role.charter,
        model: role.model ?? null,
        wake: { ...role.wake },
        activity: this._roleActivity(state, roleId, 3),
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
          title: task.title,
          status: task.status,
          priority: task.priority,
          steps: [...task.steps],
          write_scopes: [...(task.write_scopes ?? [])],
          depends_on: [...(task.depends_on ?? [])],
          dependencies_ready: this._dependenciesSatisfied(task, state),
          current_index: task.currentIndex,
          current_role: activeRole,
          failures: task.failures,
          question: task.gate?.question ?? null,
          created_at: task.createdAt,
          updated_at: task.updatedAt,
          delivered_at: task.deliveredAt ?? null,
          delivery_path: task.deliveryPath ?? null,
          worktree: task.worktree ? { ...task.worktree } : null,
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
      }
      const memory = []
      for (const [roleId, role] of Object.entries(config.roles)) {
        const text = await this._readMemory(roleId)
        memory.push({
          role: roleId,
          chars: countChars(text),
          needs_compaction: countChars(text) > config.settings.memoryWarnChars,
        })
      }
      const parallel = await this._parallelReadiness(config, state)
      return {
        initialized: true,
        workspace: this.root,
        ledger: TEAM_DIR,
        session_id: sessionId ?? null,
        project: { ...config.project },
        office: {
          title: office?.title ?? `PM · ${config.project.name}`,
          pm_session_id: pmSessionId,
          office_bound: Boolean(office),
          is_primary_pm: isPrimaryPm,
          last_seen_at: office?.lastSeenAt ?? null,
          tick: office?.tick ?? null,
        },
        roles,
        default_steps: [...config.settings.defaultSteps],
        settings: {
          maxFailures: config.settings.maxFailures,
          memoryWarnChars: config.settings.memoryWarnChars,
          staleAfterMinutes: config.settings.staleAfterMinutes,
          maxParallelWorkers: config.settings.maxParallelWorkers,
          integrationCommand: config.settings.integrationCommand,
          integrationTimeoutMs: config.settings.integrationTimeoutMs,
          serialRoles: [...config.settings.serialRoles],
          roleConcurrency: { ...config.settings.roleConcurrency },
          lockLeaseMinutes: config.settings.lockLeaseMinutes,
        },
        parallel: {
          requested: parallel.requested,
          effective_max: parallel.effective,
          available: parallel.available,
          ...(parallel.reason ? { reason: parallel.reason } : {}),
        },
        tasks,
        summary,
        memory,
        board: path.relative(this.root, this.boardFile),
      }
    })
  }
}
