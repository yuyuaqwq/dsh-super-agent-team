import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { TeamError } from './team-errors.mjs'
import { defaultTicketTypes, normalizeTicketTypes } from './ticket-types.mjs'

const ROLE_ID_RE = /^[a-z][a-z0-9_-]{0,31}$/
const TEMPLATE_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/
const MAX_STEPS = 16
const MAX_ROLES = 24
const FILE_LOCKS = new Map()

function nowIso() {
  return new Date().toISOString()
}

function trimString(value, field, { required = true, max = 8000 } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TeamError('TEMPLATE_INVALID', `${field} is required`)
    return ''
  }
  if (typeof value !== 'string') throw new TeamError('TEMPLATE_INVALID', `${field} must be a string`)
  const trimmed = value.trim()
  if (required && !trimmed) throw new TeamError('TEMPLATE_INVALID', `${field} is required`)
  if (trimmed.length > max) throw new TeamError('TEMPLATE_INVALID', `${field} is longer than ${max} characters`)
  return trimmed
}

function normalizeTemplateModel(rawModel, roleId, templateId) {
  if (rawModel === undefined || rawModel === null) return null
  if (typeof rawModel === 'string' && (rawModel.trim() === '' || rawModel.trim().toLowerCase() === 'inherit')) return null
  if (typeof rawModel !== 'object' || Array.isArray(rawModel)) {
    throw new TeamError('TEMPLATE_INVALID', `template ${templateId} role ${roleId} model must be null or an object like { "provider": "...", "model": "..." }`)
  }
  const provider = typeof rawModel.provider === 'string' ? rawModel.provider.trim() : ''
  const model = typeof rawModel.model === 'string' ? rawModel.model.trim() : ''
  if (!provider || !model) {
    throw new TeamError('TEMPLATE_INVALID', `template ${templateId} role ${roleId} model must include non-empty provider and model`)
  }
  const rawEffort = rawModel.reasoning_effort ?? rawModel.reasoningEffort
  if (rawEffort !== undefined && rawEffort !== null && typeof rawEffort !== 'string') {
    throw new TeamError('TEMPLATE_INVALID', `template ${templateId} role ${roleId} model reasoning_effort must be a string when present`)
  }
  const reasoningEffort = typeof rawEffort === 'string' ? rawEffort.trim() : ''
  return {
    provider,
    model,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  }
}

export function normalizeTeamTemplate(raw, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TeamError('TEMPLATE_INVALID', 'template must be a JSON object')
  }
  const id = trimString(raw.id, 'template id', { max: 48 })
  if (!TEMPLATE_ID_RE.test(id)) {
    throw new TeamError('TEMPLATE_INVALID', `invalid template id ${JSON.stringify(id)}; use lowercase letters, digits, "_" or "-"`)
  }
  if (options.builtin && id.startsWith('custom-')) {
    throw new TeamError('TEMPLATE_INVALID', 'built-in template ids must not use the custom- prefix')
  }
  const name = trimString(raw.name, 'template name', { max: 100 })
  const description = trimString(raw.description, 'template description', { required: false, max: 2000 })
  if (!raw.roles || typeof raw.roles !== 'object' || Array.isArray(raw.roles)) {
    throw new TeamError('TEMPLATE_INVALID', `template ${id} must define roles`)
  }
  const entries = Object.entries(raw.roles)
  if (entries.length === 0) throw new TeamError('TEMPLATE_INVALID', `template ${id} must define at least one role`)
  if (entries.length > MAX_ROLES) throw new TeamError('TEMPLATE_INVALID', `template ${id} has more than ${MAX_ROLES} roles`)
  const roles = {}
  for (const [roleId, def] of entries) {
    if (!ROLE_ID_RE.test(roleId)) {
      throw new TeamError('TEMPLATE_INVALID', `template ${id} has invalid role id ${JSON.stringify(roleId)}; use lowercase letters, digits, "_" or "-"`)
    }
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      throw new TeamError('TEMPLATE_INVALID', `template ${id} role ${roleId} must be an object`)
    }
    const roleName = trimString(def.name, `template ${id} role ${roleId} name`, { max: 100 })
    const charter = trimString(def.charter, `template ${id} role ${roleId} charter`, { max: 8000 })
    const assignable = def.assignable === undefined ? roleId !== 'pm' : Boolean(def.assignable)
    if (roleId === 'pm' && assignable) {
      throw new TeamError('TEMPLATE_INVALID', `template ${id} pm role must not be assignable`)
    }
    roles[roleId] = {
      name: roleName,
      assignable,
      charter,
      model: normalizeTemplateModel(def.model, roleId, id),
    }
  }
  if (!Object.hasOwn(roles, 'pm')) throw new TeamError('TEMPLATE_INVALID', `template ${id} must define the pm role`)
  if (!Object.values(roles).some((role) => role.assignable)) {
    throw new TeamError('TEMPLATE_INVALID', `template ${id} must define at least one assignable role`)
  }
  if (!Array.isArray(raw.default_steps) || raw.default_steps.length === 0) {
    throw new TeamError('TEMPLATE_INVALID', `template ${id} must define at least one default step`)
  }
  const defaultSteps = []
  for (const step of raw.default_steps) {
    if (typeof step !== 'string' || !ROLE_ID_RE.test(step)) {
      throw new TeamError('TEMPLATE_INVALID', `template ${id} default_steps contains an invalid role id`)
    }
    if (!roles[step]?.assignable) {
      throw new TeamError('TEMPLATE_INVALID', `template ${id} default step ${step} is missing or not assignable`)
    }
    if (!defaultSteps.includes(step)) defaultSteps.push(step)
  }
  if (defaultSteps.length > MAX_STEPS) throw new TeamError('TEMPLATE_INVALID', `template ${id} has more than ${MAX_STEPS} default steps`)
  const ticketTypes = normalizeTicketTypes(
    Array.isArray(raw.ticket_types) ? raw.ticket_types : defaultTicketTypes(roles, defaultSteps),
    roles,
    defaultSteps,
    { errorCode: 'TEMPLATE_INVALID' },
  )
  return {
    id,
    name,
    description,
    builtin: Boolean(options.builtin),
    roles,
    default_steps: defaultSteps,
    ticket_types: ticketTypes,
    created_at: typeof options.created_at === 'string' ? options.created_at : null,
    updated_at: typeof options.updated_at === 'string' ? options.updated_at : null,
  }
}

const PM_ROLE = {
  name: '项目经理（PM）',
  assignable: false,
  charter: '你是用户唯一接口：把需求变成可验收任务，决定优先级与派发，组织内部评审，汇总并交付最终结果。只在需要用户拍板、真实阻塞或最终交付时通知用户；不亲自完成具体业务实现。',
  model: null,
}

function role(name, charter, assignable = true) {
  return { name, assignable, charter, model: null }
}

export const BUILTIN_TEMPLATES = [
  normalizeTeamTemplate({
    id: 'general',
    name: '通用团队',
    description: '通用团队：规划、执行、验收、评审四步分工；适合还不确定专业方向的第一个项目。',
    roles: {
      pm: PM_ROLE,
      planner: role('规划 / 架构', '把任务目标变成可执行的方案、步骤和验收标准，写清范围、风险、依赖与边界；不写业务实现，不替用户擅自改需求。'),
      developer: role('执行 / 开发', '按已给出的目标、方案和验收标准完成具体工作。只修改授权范围，提供改动或产物说明与真实自检证据；不改验收标准，不伪造结果。'),
      tester: role('测试 / 验收', '独立验证验收标准：检查真实产物、运行测试、复现问题。不要复述执行者的自我评价；通过时给出证据，不通过时给出可复现的失败证据并打回。'),
      auditor: role('审计 / 评审', '只读审查最终改动或交付物：边界、安全、回归风险、文档与规则一致性。发现问题可以打回并要求修改；不要直接实现功能。'),
    },
    default_steps: ['planner', 'developer', 'tester', 'auditor'],
  }, { builtin: true }),
  normalizeTeamTemplate({
    id: 'software-dev',
    name: '软件研发团队',
    description: '软件研发团队：需求/架构 → 开发 → 测试/验收 → 代码评审；适合应用、服务和工具开发。',
    roles: {
      pm: PM_ROLE,
      architect: role('需求 / 架构', '澄清需求与约束，给出模块边界、接口或数据设计、实施拆分和验收清单；识别兼容性、性能、安全与回归风险。不直接写业务实现。'),
      developer: role('开发', '按已确认的方案实现代码与必要测试，只修改授权范围；完成后说明变更、运行真实测试并给出证据，不擅自扩大改动范围。'),
      tester: role('测试 / 验收', '独立按验收标准运行测试、检查产物与边界条件；给出真实命令和测试证据；失败时给出可复现步骤并打回，不转述开发者的自评。'),
      reviewer: role('代码评审', '只读审查实现是否满足设计、可维护性、兼容性、安全与测试覆盖；发现缺陷时给出具体位置和修改要求并打回；不直接提交实现。'),
    },
    default_steps: ['architect', 'developer', 'tester', 'reviewer'],
  }, { builtin: true }),
  normalizeTeamTemplate({
    id: 'game-dev',
    name: '游戏开发团队',
    description: '游戏开发团队：在通用流程中增加可选的数值/平衡与美术/表现岗位；适合玩法、数值、界面与体验迭代。',
    roles: {
      pm: PM_ROLE,
      planner: role('策划 / 架构', '把任务目标变成可执行的实现方案和可验证的验收标准。写清范围、步骤、风险和依赖；不写业务实现，不替用户擅自改需求。'),
      balance: role('数值 / 平衡', '把设计意图转成可验证的数值模型（战斗、经济、成长曲线等），给出参数建议、验证指标和仿真证据；不直接改正式配置，由策划或开发落表。'),
      developer: role('开发', '按已给出的目标、方案和验收标准实现改动。只修改授权范围，完成后提供改动说明与真实自测证据；不改验收标准，不伪造测试结果。'),
      artist: role('美术 / 表现', '负责美术风格、界面、角色、场景表现与视觉资源的可落地方案，给出风格约束、素材清单、排版或制作步骤，并记录实际产物与限制；不擅自改动数值或业务逻辑。缺少出图工具时如实说明，可先交付可执行的设计稿或资源规范。'),
      tester: role('测试 / 验收', '独立验证验收标准：检查真实产物、运行测试、复现问题。不要复述开发者的自我评价；通过时给出证据，不通过时给出可复现的失败证据并打回。'),
      auditor: role('审计 / 评审', '只读审查最终改动：边界、安全、回归风险、文档与规则一致性。发现问题可以打回并要求修改；不要直接实现功能。'),
    },
    default_steps: ['planner', 'developer', 'tester', 'auditor'],
  }, { builtin: true }),
  normalizeTeamTemplate({
    id: 'art-team',
    name: '美术团队',
    description: '美术团队：美术总监定风格，概念设计、制作/出图、审图/验收依次交付；适合角色、场景、界面与视觉素材项目。',
    roles: {
      pm: PM_ROLE,
      'art-director': role('美术总监 / 风格', '确定项目的美术方向、风格语言、色彩、构图、材质和一致性标准，输出可检查的美术规范和评审要点；不直接替代制作岗完成全部资源，也不擅自改需求。'),
      'concept-artist': role('概念设计', '把美术方向展开成角色、场景、界面等概念方案，给出构图、配色、材质、关键元素与可执行的设计说明或提示词草案；保留变体与取舍理由，不把文字描述冒充已完成的成品。'),
      'production-artist': role('制作 / 出图', '按已确认的概念方向和规范制作、整理或生成美术资源，记录实际使用的工具、参数、产物路径与局限；只处理授权范围，输出可复核的文件、截图或说明，不用文字冒充完成品。'),
      'art-reviewer': role('审图 / 验收', '独立检查美术产物是否满足风格、可读性、构图、清晰度、一致性与交付规范；给出具体问题和可复核证据，通过时说明依据，不通过时打回并要求修改。'),
    },
    default_steps: ['concept-artist', 'production-artist', 'art-reviewer'],
  }, { builtin: true }),
  normalizeTeamTemplate({
    id: 'quick-fix',
    name: '快速修复团队',
    description: '轻量两岗流程：开发修复 → 独立测试/验收；适合边界清晰的小修和低风险改动，仍保留独立验收。',
    roles: {
      pm: PM_ROLE,
      developer: role('开发 / 修复', '按已给出的目标和验收标准完成小范围修复。只修改授权范围，提供改动说明和真实自测证据；不改验收标准，不伪造结果。'),
      tester: role('测试 / 验收', '独立验证小修是否满足验收标准：检查真实产物、运行相关测试、复现问题。通过时给出证据，不通过时给出可复现的失败证据并打回。'),
    },
    default_steps: ['developer', 'tester'],
  }, { builtin: true }),
  normalizeTeamTemplate({
    id: 'research',
    name: '研究 / 规划团队',
    description: '轻量单岗流程：只做研究、方案和验收标准梳理；适合调研、设计和排期，不产出业务实现。',
    roles: {
      pm: PM_ROLE,
      planner: role('研究 / 规划', '澄清问题与约束，收集证据，给出可验证的方案、风险、依赖和验收标准；不修改业务实现，不把推测写成已证实结论。'),
    },
    default_steps: ['planner'],
  }, { builtin: true }),
]

export function cloneBuiltinTemplates() {
  return BUILTIN_TEMPLATES.map((template) => structuredClone(template))
}

export function builtinTemplate(id) {
  const template = BUILTIN_TEMPLATES.find((entry) => entry.id === id)
  return template ? structuredClone(template) : null
}

export function templateRolesFromSnapshot(snapshot) {
  const roles = {}
  for (const role of snapshot.roles ?? []) {
    roles[role.role] = {
      name: role.name,
      assignable: role.assignable,
      charter: role.charter,
      model: role.model ?? null,
    }
  }
  return {
    roles,
    default_steps: [...(snapshot.default_steps ?? [])],
    ...(Array.isArray(snapshot.ticket_types) ? { ticket_types: structuredClone(snapshot.ticket_types) } : {}),
  }
}

export function buildTeamTemplateApplyPlan({ template, currentRoles = {}, currentDefaultSteps = [], currentTicketTypes = [], tasks = [] }) {
  if (!template || typeof template !== 'object' || !template.roles) {
    throw new TeamError('TEMPLATE_INVALID', 'template roles are required')
  }
  const hasTasks = Array.isArray(tasks) && tasks.length > 0
  const mode = hasTasks ? 'merge' : 'replace'
  const currentIds = Object.keys(currentRoles)
  const templateIds = Object.keys(template.roles)
  const undelivered = tasks.filter((task) => !['delivered', 'cancelled'].includes(task.status))
  const referencingTasks = (roleId) => undelivered
    .filter((task) => Array.isArray(task.steps) && task.steps.includes(roleId))
    .map((task) => task.id)
  const targetRoles = {}
  const rolesAdded = []
  const rolesUpdated = []
  const assignmentWarnings = []
  for (const [roleId, templateRole] of Object.entries(template.roles)) {
    const existing = currentRoles[roleId]
    let assignable = Boolean(templateRole.assignable)
    if (mode === 'merge' && existing && existing.assignable === true && templateRole.assignable === false) {
      const references = referencingTasks(roleId)
      if (references.length > 0) {
        assignable = true
        assignmentWarnings.push({ role: roleId, task_ids: references })
      }
    }
    const model = mode === 'replace' || !existing
      ? (templateRole.model ?? null)
      : (existing.model ?? null)
    const nextRole = {
      name: templateRole.name,
      assignable,
      charter: templateRole.charter,
      model,
      codename: existing?.codename ?? templateRole.codename ?? null,
      wake: existing?.wake
        ? { enabled: Boolean(existing.wake.enabled), every_minutes: existing.wake.every_minutes ?? 30 }
        : { enabled: false, every_minutes: 30 },
    }
    targetRoles[roleId] = nextRole
    if (!existing) {
      rolesAdded.push(roleId)
      continue
    }
    const fields = []
    if (existing.name !== nextRole.name) fields.push('name')
    if (existing.charter !== nextRole.charter) fields.push('charter')
    if (Boolean(existing.assignable) !== Boolean(nextRole.assignable)) fields.push('assignable')
    if (mode === 'replace' && JSON.stringify(existing.model ?? null) !== JSON.stringify(nextRole.model ?? null)) fields.push('model')
    if (fields.length > 0) rolesUpdated.push({ role: roleId, fields })
  }
  const rolesRemoved = mode === 'replace' ? currentIds.filter((id) => !templateIds.includes(id)) : []
  const rolesKept = mode === 'merge' ? currentIds.filter((id) => !templateIds.includes(id)) : []
  const nextRoles = mode === 'replace' ? targetRoles : { ...currentRoles, ...targetRoles }
  const nextDefaultSteps = [...template.default_steps]
  for (const roleId of nextDefaultSteps) {
    if (!nextRoles[roleId]?.assignable) {
      throw new TeamError('TEMPLATE_INVALID', `template default step ${roleId} is not an assignable role after applying`)
    }
  }
  const templateTicketTypes = normalizeTicketTypes(
    Array.isArray(template.ticket_types) ? template.ticket_types : defaultTicketTypes(nextRoles, nextDefaultSteps),
    nextRoles,
    nextDefaultSteps,
  )
  const templateTypeKeys = new Set(templateTicketTypes.map(type => type.key))
  const keptTicketTypes = mode === 'merge'
    ? (Array.isArray(currentTicketTypes) ? currentTicketTypes : [])
      .filter(type => type && typeof type.key === 'string' && !templateTypeKeys.has(type.key))
    : []
  const nextTicketTypes = [...templateTicketTypes, ...keptTicketTypes]
  const currentByKey = new Map((Array.isArray(currentTicketTypes) ? currentTicketTypes : []).map(type => [type.key, type]))
  const ticketTypesAdded = templateTicketTypes.filter(type => !currentByKey.has(type.key)).map(type => type.key)
  const ticketTypesUpdated = templateTicketTypes
    .filter(type => currentByKey.has(type.key) && JSON.stringify(currentByKey.get(type.key)) !== JSON.stringify(type))
    .map(type => type.key)
  const ticketTypesRemoved = (Array.isArray(currentTicketTypes) ? currentTicketTypes : [])
    .filter(type => !templateTypeKeys.has(type.key) && mode === 'replace')
    .map(type => type.key)
  const ticketTypesKept = keptTicketTypes.map(type => type.key)
  return {
    mode,
    has_tasks: hasTasks,
    task_count: tasks.length,
    next_roles: nextRoles,
    next_default_steps: nextDefaultSteps,
    next_ticket_types: nextTicketTypes,
    roles_added: rolesAdded,
    roles_updated: rolesUpdated,
    roles_removed: rolesRemoved,
    roles_kept: rolesKept,
    assignment_warnings: assignmentWarnings,
    default_steps_before: [...currentDefaultSteps],
    default_steps_after: [...nextDefaultSteps],
    ticket_types_added: ticketTypesAdded,
    ticket_types_updated: ticketTypesUpdated,
    ticket_types_removed: ticketTypesRemoved,
    ticket_types_kept: ticketTypesKept,
  }
}

export async function resolveTemplateModelPreferences(ctx, template) {
  const resolved = structuredClone(template)
  const fallbacks = []
  const llm = typeof ctx?.get === 'function' ? ctx.get('llm') : undefined
  for (const [roleId, role] of Object.entries(resolved.roles)) {
    const model = role.model
    if (!model) continue
    let available = false
    if (llm && typeof llm.isModelInCatalog === 'function') {
      try {
        available = Boolean(await llm.isModelInCatalog(model.provider, model.model))
      } catch {
        available = false
      }
    }
    if (!available) {
      fallbacks.push({
        role: roleId,
        provider: model.provider,
        model: model.model,
        ...(model.reasoning_effort ? { reasoning_effort: model.reasoning_effort } : {}),
      })
      role.model = null
    }
  }
  return { template: resolved, fallbacks }
}

export function defaultTemplateFile() {
  const profileDir = typeof process.env.DSH_PROFILE_DIR === 'string' ? process.env.DSH_PROFILE_DIR.trim() : ''
  const base = profileDir || path.join(os.homedir(), '.dsh')
  return path.join(base, 'superteam-templates.json')
}

async function withFileLock(file, fn) {
  const key = path.resolve(file)
  const previous = FILE_LOCKS.get(key) ?? Promise.resolve()
  let release
  const current = new Promise((resolve) => { release = resolve })
  const tail = previous.then(() => current, () => current)
  FILE_LOCKS.set(key, tail)
  await previous.catch(() => {})
  try {
    return await fn()
  } finally {
    release()
    if (FILE_LOCKS.get(key) === tail) FILE_LOCKS.delete(key)
  }
}

async function readLibraryFile(file) {
  let text
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { version: 1, templates: {} }
    throw new TeamError('TEMPLATE_STORE_INVALID', `cannot read custom template library: ${error.message}`)
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new TeamError('TEMPLATE_STORE_INVALID', `custom template library contains invalid JSON: ${error.message}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.version !== 1
    || !raw.templates || typeof raw.templates !== 'object' || Array.isArray(raw.templates)) {
    throw new TeamError('TEMPLATE_STORE_INVALID', 'custom template library must be { "version": 1, "templates": { ... } }')
  }
  const templates = Object.create(null)
  for (const [id, stored] of Object.entries(raw.templates)) {
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
      throw new TeamError('TEMPLATE_STORE_INVALID', `custom template ${id} is malformed`)
    }
    if (builtinTemplate(id)) {
      throw new TeamError('TEMPLATE_STORE_INVALID', `custom template ${id} would shadow a built-in template`)
    }
    try {
      templates[id] = normalizeTeamTemplate({ ...stored, builtin: false, id }, {
        builtin: false,
        created_at: typeof stored.created_at === 'string' ? stored.created_at : null,
        updated_at: typeof stored.updated_at === 'string' ? stored.updated_at : null,
      })
    } catch (error) {
      throw new TeamError('TEMPLATE_STORE_INVALID', `custom template ${id} is invalid: ${error.message}`)
    }
  }
  return { version: 1, templates }
}

async function writeLibraryFile(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

export class TemplateLibrary {
  constructor(options = {}) {
    this.file = options.file ? path.resolve(options.file) : defaultTemplateFile()
  }

  async listCustom() {
    return withFileLock(this.file, async () => {
      const data = await readLibraryFile(this.file)
      return Object.values(data.templates)
        .map((template) => structuredClone(template))
        .sort((a, b) => a.name.localeCompare(b.name))
    })
  }

  async list() {
    return [...cloneBuiltinTemplates(), ...await this.listCustom()]
  }

  async get(id) {
    if (typeof id !== 'string' || !TEMPLATE_ID_RE.test(id)) throw new TeamError('TEMPLATE_INVALID', 'template id is invalid')
    const builtin = builtinTemplate(id)
    if (builtin) return builtin
    return withFileLock(this.file, async () => {
      const data = await readLibraryFile(this.file)
      const template = Object.hasOwn(data.templates, id) ? data.templates[id] : undefined
      if (!template) throw new TeamError('TEMPLATE_NOT_FOUND', `unknown template ${JSON.stringify(id)}`)
      return structuredClone(template)
    })
  }

  async create(input = {}) {
    return withFileLock(this.file, async () => {
      const data = await readLibraryFile(this.file)
      let id
      do {
        id = `custom-${randomUUID().slice(0, 8)}`
      } while (Object.hasOwn(data.templates, id) || builtinTemplate(id))
      const now = nowIso()
      const template = normalizeTeamTemplate({ ...input, id }, {
        builtin: false,
        created_at: now,
        updated_at: now,
      })
      data.templates[id] = template
      await writeLibraryFile(this.file, data)
      return structuredClone(template)
    })
  }

  async update(id, input = {}) {
    if (typeof id !== 'string' || !TEMPLATE_ID_RE.test(id)) {
      throw new TeamError('TEMPLATE_INVALID', 'template id is required')
    }
    if (builtinTemplate(id)) {
      throw new TeamError('TEMPLATE_BUILTIN_READONLY', 'built-in templates are read-only; duplicate one as a custom template first')
    }
    return withFileLock(this.file, async () => {
      const data = await readLibraryFile(this.file)
      const existing = Object.hasOwn(data.templates, id) ? data.templates[id] : undefined
      if (!existing) throw new TeamError('TEMPLATE_NOT_FOUND', `unknown custom template ${JSON.stringify(id)}`)
      const template = normalizeTeamTemplate({ ...input, id }, {
        builtin: false,
        created_at: existing.created_at,
        updated_at: nowIso(),
      })
      data.templates[id] = template
      await writeLibraryFile(this.file, data)
      return structuredClone(template)
    })
  }

  async remove(id) {
    if (typeof id !== 'string' || !TEMPLATE_ID_RE.test(id)) {
      throw new TeamError('TEMPLATE_INVALID', 'template id is required')
    }
    if (builtinTemplate(id)) {
      throw new TeamError('TEMPLATE_BUILTIN_READONLY', 'built-in templates are read-only')
    }
    return withFileLock(this.file, async () => {
      const data = await readLibraryFile(this.file)
      if (!Object.hasOwn(data.templates, id)) throw new TeamError('TEMPLATE_NOT_FOUND', `unknown custom template ${JSON.stringify(id)}`)
      delete data.templates[id]
      await writeLibraryFile(this.file, data)
      return true
    })
  }
}
