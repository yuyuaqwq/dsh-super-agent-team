import { TeamError } from './team-errors.mjs'

export const TICKET_TYPE_KEY_RE = /^[a-z][a-z0-9_-]{0,31}$/
export const MAX_TICKET_TYPES = 24
export const MAX_TICKET_TYPE_STEPS = 16
export const TICKET_COLOR_TONES = ['neutral', 'accent', 'success', 'warn', 'error', 'idle', 'teal', 'violet']

const BUILTIN_TICKET_TYPES = [
  {
    key: 'feature',
    label: '需求',
    description: '用户或策划提出的功能/体验需求，通常按策划、开发、测试、审计流转。',
    color: 'success',
  },
  {
    key: 'bug',
    label: '缺陷',
    description: '测试或用户发现的可复现缺陷；默认从修复岗位开始，再回到测试验收。',
    color: 'error',
  },
  {
    key: 'task',
    label: '任务',
    description: '边界清晰的执行任务，使用当前团队的默认流程。',
    color: 'accent',
  },
  {
    key: 'research',
    label: '调研',
    description: '调研、方案或技术预研，产出结论与建议。',
    color: 'idle',
  },
  {
    key: 'chore',
    label: '杂项',
    description: '维护、清理、文档和常规杂项工作。',
    color: 'neutral',
  },
  {
    key: 'epic',
    label: '史诗',
    description: '可以容纳多个子工单的大主题。',
    color: 'violet',
  },
]

export const BUILTIN_TICKET_TYPE_KEYS = BUILTIN_TICKET_TYPES.map(type => type.key)

function defaultTicketTypeColor(key) {
  return BUILTIN_TICKET_TYPES.find(def => def.key === key)?.color ?? 'teal'
}

function normalizeTicketColor(value, key, errorCode) {
  const color = value === undefined || value === null || value === '' ? defaultTicketTypeColor(key) : value
  if (typeof color !== 'string' || !TICKET_COLOR_TONES.includes(color)) {
    throw new TeamError(errorCode, `ticket type ${key} color must be one of ${TICKET_COLOR_TONES.join(', ')}`)
  }
  return color
}

function requiredText(value, field, { max, errorCode }) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TeamError(errorCode, `${field} must be a non-empty string`)
  }
  const text = value.trim()
  if (text.length > max) throw new TeamError(errorCode, `${field} must be at most ${max} characters`)
  return text
}

function optionalText(value, field, { max, errorCode }) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new TeamError(errorCode, `${field} must be a string`)
  const text = value.trim()
  if (text.length > max) throw new TeamError(errorCode, `${field} must be at most ${max} characters`)
  return text
}

function assignableSteps(roles, steps) {
  return steps.filter(roleId => roles?.[roleId]?.assignable === true)
}

export function teamDefaultSteps(roles, fallback = []) {
  const steps = []
  for (const roleId of fallback) {
    if (roles?.[roleId]?.assignable && !steps.includes(roleId)) steps.push(roleId)
  }
  if (steps.length > 0) return steps
  return Object.entries(roles ?? {})
    .filter(([, role]) => role?.assignable)
    .map(([roleId]) => roleId)
    .slice(0, MAX_TICKET_TYPE_STEPS)
}

export function defaultStepsForType(key, roles, defaultSteps) {
  const fallback = teamDefaultSteps(roles, defaultSteps)
  if (key !== 'bug') return fallback
  const bugSteps = ['developer', 'tester']
  if (!assignableSteps(roles, bugSteps).length || assignableSteps(roles, bugSteps).length < bugSteps.length) return fallback
  const steps = [...bugSteps]
  for (const roleId of ['auditor', 'reviewer']) {
    if (roles?.[roleId]?.assignable && !steps.includes(roleId)) steps.push(roleId)
  }
  return steps
}

export function defaultTicketTypes(roles, defaultSteps = []) {
  const fallback = teamDefaultSteps(roles, defaultSteps)
  return BUILTIN_TICKET_TYPES.map(def => ({
    key: def.key,
    label: def.label,
    description: def.description,
    color: def.color,
    steps: defaultStepsForType(def.key, roles, fallback),
  }))
}

export function normalizeTicketTypeDefinition(raw, roles, defaultSteps = [], options = {}) {
  const errorCode = options.errorCode ?? 'TICKET_TYPE_INVALID'
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError(errorCode, 'each ticket type must be an object')
  }
  const key = typeof raw.key === 'string' ? raw.key.trim() : ''
  if (!TICKET_TYPE_KEY_RE.test(key)) {
    throw new TeamError(errorCode, `invalid ticket type key ${JSON.stringify(raw.key)}; use lowercase letters, digits, "_" or "-"`)
  }
  const label = requiredText(raw.label, `ticket type ${key} label`, { max: 60, errorCode })
  const description = optionalText(raw.description, `ticket type ${key} description`, { max: 500, errorCode })
  const color = normalizeTicketColor(raw.color, key, errorCode)
  const fallback = defaultStepsForType(key, roles, defaultSteps)
  let steps
  if (raw.steps === undefined || raw.steps === null) {
    steps = fallback
  } else {
    if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
      throw new TeamError(errorCode, `ticket type ${key} steps must contain at least one assignable role`)
    }
    steps = []
    for (const roleId of raw.steps) {
      if (typeof roleId !== 'string' || !roles?.[roleId]?.assignable) {
        throw new TeamError(errorCode, `ticket type ${key} step ${JSON.stringify(roleId)} is not an assignable role`)
      }
      if (!steps.includes(roleId)) steps.push(roleId)
    }
    if (steps.length > MAX_TICKET_TYPE_STEPS) {
      throw new TeamError(errorCode, `ticket type ${key} has more than ${MAX_TICKET_TYPE_STEPS} steps`)
    }
  }
  if (!steps.length) throw new TeamError(errorCode, `ticket type ${key} has no assignable workflow roles`)
  return { key, label, description, color, steps }
}

export function normalizeTicketTypes(rawTypes, roles, defaultSteps = [], options = {}) {
  const errorCode = options.errorCode ?? 'TICKET_TYPE_INVALID'
  if (!Array.isArray(rawTypes)) throw new TeamError(errorCode, 'ticket_types must be an array')
  if (rawTypes.length === 0) throw new TeamError(errorCode, 'ticket_types must contain at least one type')
  if (rawTypes.length > MAX_TICKET_TYPES) {
    throw new TeamError(errorCode, `ticket_types may contain at most ${MAX_TICKET_TYPES} types`)
  }
  const seen = new Set()
  const normalized = []
  for (const raw of rawTypes) {
    const type = normalizeTicketTypeDefinition(raw, roles, defaultSteps, { errorCode })
    if (seen.has(type.key)) throw new TeamError(errorCode, `duplicate ticket type key ${type.key}`)
    seen.add(type.key)
    normalized.push(type)
  }
  return normalized
}

// Roles can be removed or made non-assignable while a project keeps custom
// ticket types. Repair type workflows before normalizing a config written by a
// role/template operation so a stale role id never bricks the project.
export function repairTicketTypesForRoles(rawTypes, roles, defaultSteps = []) {
  const fallback = teamDefaultSteps(roles, defaultSteps)
  const source = Array.isArray(rawTypes) && rawTypes.length > 0 ? rawTypes : defaultTicketTypes(roles, fallback)
  const seen = new Set()
  const repaired = []
  for (const raw of source) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const rawKey = typeof raw.key === 'string' ? raw.key.trim() : ''
    if (!TICKET_TYPE_KEY_RE.test(rawKey) || seen.has(rawKey)) continue
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 60) : rawKey
    const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : ''
    const color = TICKET_COLOR_TONES.includes(raw.color) ? raw.color : defaultTicketTypeColor(rawKey)
    const rawSteps = Array.isArray(raw.steps) ? raw.steps : []
    const steps = []
    for (const roleId of rawSteps) {
      if (typeof roleId === 'string' && roles?.[roleId]?.assignable && !steps.includes(roleId)) steps.push(roleId)
    }
    if (steps.length === 0) steps.push(...fallback)
    seen.add(rawKey)
    repaired.push({ key: rawKey, label, description, color, steps: steps.slice(0, MAX_TICKET_TYPE_STEPS) })
  }
  if (repaired.length === 0) return defaultTicketTypes(roles, fallback)
  return repaired
}
