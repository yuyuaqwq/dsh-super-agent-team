import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError } from './team-errors.mjs'

const SHARED_VIEW_ID_RE = /^S\d{4,}$/
const MAX_SHARED_VIEWS = 100
const TICKET_FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/
const TASK_VIEW_LAYOUTS = ['list', 'board']
const TASK_VIEW_STATUSES = ['all', 'pending', 'active', 'delivering', 'ready_delivery', 'needs_human', 'delivered', 'cancelled']
const TASK_TYPES = ['feature', 'bug', 'task', 'research', 'chore', 'epic']
const FILE_LOCKS = new Map()

function nowIso() {
  return new Date().toISOString()
}

function compactString(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

export function defaultSharedViewsFile() {
  const profileDir = typeof process.env.DSH_PROFILE_DIR === 'string' ? process.env.DSH_PROFILE_DIR.trim() : ''
  const base = profileDir || path.join(os.homedir(), '.dsh')
  return path.join(base, 'superteam-shared-views.json')
}

async function withSharedFileLock(file, fn) {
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

function normalizeViewFilters(raw, fail) {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('view filters must be an object')
  const status = typeof raw.status === 'string' && TASK_VIEW_STATUSES.includes(raw.status) ? raw.status : 'all'
  const type = typeof raw.type === 'string' && (raw.type === 'all' || TASK_TYPES.includes(raw.type)) ? raw.type : 'all'
  const label = typeof raw.label === 'string' && raw.label.trim() && raw.label.trim().length <= 40 ? raw.label.trim() : 'all'
  const query = typeof raw.query === 'string' ? raw.query.slice(0, 200) : ''
  const filters = { status, type, label, query }
  if (raw.custom_fields !== undefined && raw.custom_fields !== null) {
    if (typeof raw.custom_fields !== 'object' || Array.isArray(raw.custom_fields)) {
      fail('view filters.custom_fields must be an object')
    }
    const custom = {}
    let count = 0
    for (const [key, value] of Object.entries(raw.custom_fields)) {
      if (value === undefined || value === null || value === '') continue
      if (!TICKET_FIELD_KEY_RE.test(key)) fail(`invalid custom field key ${JSON.stringify(key)}`)
      if (typeof value === 'string') {
        const text = value.trim()
        if (text) custom[key] = text
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        custom[key] = value
      } else if (typeof value === 'boolean') {
        custom[key] = value
      } else {
        fail(`custom field filter ${JSON.stringify(key)} has an unsupported value`)
      }
      count += 1
      if (count > 30) fail('a shared view may contain at most 30 custom field filters')
    }
    if (Object.keys(custom).length > 0) filters.custom_fields = custom
  }
  return filters
}

function normalizeSharedView(raw, { code = 'SHARED_VIEWS_INVALID' } = {}) {
  const fail = (message) => { throw new TeamError(code, message) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('each shared view must be an object')
  const name = compactString(raw.name)
  if (!name || name.length > 40) fail('shared view name must be 1-40 characters')
  if (!TASK_VIEW_LAYOUTS.includes(raw.layout)) fail('shared view layout must be list or board')
  return { name, layout: raw.layout, filters: normalizeViewFilters(raw.filters, fail) }
}

async function readSharedFile(file) {
  let text
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw new TeamError('SHARED_VIEWS_INVALID', `cannot read shared views: ${error.message}`)
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new TeamError('SHARED_VIEWS_INVALID', `shared views file contains invalid JSON: ${error.message}`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.views)) {
    throw new TeamError('SHARED_VIEWS_INVALID', 'shared views file must be { "schemaVersion": 1, "views": [...] }')
  }
  if (raw.views.length > MAX_SHARED_VIEWS) {
    throw new TeamError('SHARED_VIEWS_INVALID', `shared views file exceeds the limit of ${MAX_SHARED_VIEWS} views`)
  }
  const views = []
  const seen = new Set()
  for (const entry of raw.views) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TeamError('SHARED_VIEWS_INVALID', 'shared view entry must be an object')
    }
    const id = typeof entry.id === 'string' && SHARED_VIEW_ID_RE.test(entry.id) ? entry.id : null
    if (!id || seen.has(id)) throw new TeamError('SHARED_VIEWS_INVALID', `shared view id ${JSON.stringify(entry.id)} is invalid or duplicated`)
    const originRoot = typeof entry.origin_root === 'string' && entry.origin_root.trim() ? path.resolve(entry.origin_root) : null
    if (!originRoot) throw new TeamError('SHARED_VIEWS_INVALID', `shared view ${id} is missing origin_root`)
    const normalized = normalizeSharedView(entry)
    seen.add(id)
    views.push({
      id,
      ...normalized,
      origin_root: originRoot,
      origin_project: compactString(entry.origin_project).slice(0, 80) || '未命名项目',
      created_at: typeof entry.created_at === 'string' ? entry.created_at : null,
      updated_at: typeof entry.updated_at === 'string' ? entry.updated_at : null,
    })
  }
  return views
}

async function writeSharedFile(file, views) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify({ schemaVersion: 1, views }, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

export class SharedViewLibrary {
  constructor(options = {}) {
    this.file = options.file ? path.resolve(options.file) : defaultSharedViewsFile()
  }

  async list() {
    return withSharedFileLock(this.file, async () => structuredClone(await readSharedFile(this.file)))
  }

  async publish(view, { originRoot, originProject } = {}) {
    return withSharedFileLock(this.file, async () => {
      const normalized = normalizeSharedView(view, { code: 'SHARED_VIEW_INVALID' })
      const root = typeof originRoot === 'string' && originRoot.trim() ? path.resolve(originRoot) : null
      if (!root) throw new TeamError('SHARED_VIEW_INVALID', 'originRoot is required to publish a shared view')
      const project = compactString(originProject).slice(0, 80) || null
      const views = await readSharedFile(this.file)
      const at = nowIso()
      const nameKey = normalized.name.toLowerCase()
      const index = views.findIndex(entry => entry.name.toLowerCase() === nameKey)
      const existing = index >= 0 ? views[index] : null
      if (existing && existing.origin_root !== root) {
        throw new TeamError('SHARED_VIEW_NAME_TAKEN', `shared view name "${normalized.name}" is already used by project ${existing.origin_project}`)
      }
      let entry
      let created = false
      if (existing) {
        entry = {
          ...existing,
          ...normalized,
          origin_project: project || existing.origin_project,
          updated_at: at,
        }
        views[index] = entry
      } else {
        if (views.length >= MAX_SHARED_VIEWS) {
          throw new TeamError('SHARED_VIEW_LIMIT', `at most ${MAX_SHARED_VIEWS} shared views are supported`)
        }
        const nextNumber = views.reduce((max, item) => Math.max(max, Number(item.id.slice(1))), 0) + 1
        entry = {
          id: `S${String(nextNumber).padStart(4, '0')}`,
          ...normalized,
          origin_root: root,
          origin_project: project || '未命名项目',
          created_at: at,
          updated_at: at,
        }
        views.push(entry)
        created = true
      }
      await writeSharedFile(this.file, views)
      return { view: structuredClone(entry), views: structuredClone(views), created }
    })
  }

  async remove(viewId, { originRoot } = {}) {
    return withSharedFileLock(this.file, async () => {
      const id = typeof viewId === 'string' ? viewId.trim() : ''
      if (!SHARED_VIEW_ID_RE.test(id)) throw new TeamError('INVALID_ARGS', 'view_id must look like S0001')
      const root = typeof originRoot === 'string' && originRoot.trim() ? path.resolve(originRoot) : null
      if (!root) throw new TeamError('SHARED_VIEW_INVALID', 'originRoot is required to remove a shared view')
      const views = await readSharedFile(this.file)
      const index = views.findIndex(entry => entry.id === id)
      if (index < 0) throw new TeamError('SHARED_VIEW_NOT_FOUND', `no shared view ${id}`)
      if (views[index].origin_root !== root) {
        throw new TeamError('SHARED_VIEW_FORBIDDEN', `shared view ${id} belongs to another project and can only be removed there`)
      }
      const [removed] = views.splice(index, 1)
      await writeSharedFile(this.file, views)
      return { removed: structuredClone(removed), views: structuredClone(views) }
    })
  }
}
