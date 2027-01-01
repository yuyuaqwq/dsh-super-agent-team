import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TeamError } from './team-errors.mjs'

export const LEDGER_SCHEMA_VERSION = 8
const DATA_VERSIONS = new Map()

export function ledgerDataVersion(root) {
  return DATA_VERSIONS.get(path.resolve(root)) ?? 0
}

function bumpDataVersion(root) {
  const key = path.resolve(root)
  DATA_VERSIONS.set(key, (DATA_VERSIONS.get(key) ?? 0) + 1)
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ledger_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  status TEXT NOT NULL,
  type TEXT,
  assignee_role TEXT,
  reporter_role TEXT,
  version_id TEXT,
  version_gate INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_role);
CREATE INDEX IF NOT EXISTS idx_tasks_reporter ON tasks(reporter_role);
CREATE INDEX IF NOT EXISTS idx_tasks_version ON tasks(version_id);
CREATE INDEX IF NOT EXISTS idx_tasks_type ON tasks(type);
CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updated_at);
CREATE TABLE IF NOT EXISTS task_history (
  task_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at TEXT,
  role TEXT,
  outcome TEXT,
  data TEXT NOT NULL,
  PRIMARY KEY (task_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_task_history_task ON task_history(task_id, seq);
CREATE TABLE IF NOT EXISTS task_comments (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  comment_id TEXT,
  created_at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, seq);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  revision INTEGER,
  status TEXT,
  updated_at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_versions_status ON versions(status);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT,
  event TEXT,
  task_id TEXT,
  role TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_task ON events(task_id);
CREATE INDEX IF NOT EXISTS idx_events_event ON events(event);
CREATE TABLE IF NOT EXISTS employees (
  uid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  charter TEXT NOT NULL,
  model TEXT,
  wake_enabled INTEGER NOT NULL DEFAULT 0,
  wake_every_minutes INTEGER NOT NULL DEFAULT 30,
  dispatch_via_chat INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_employees_enabled ON employees(enabled);
CREATE TABLE IF NOT EXISTS employee_roles (
  uid TEXT NOT NULL,
  role_id TEXT NOT NULL,
  PRIMARY KEY (uid, role_id)
);
CREATE INDEX IF NOT EXISTS idx_employee_roles_role ON employee_roles(role_id, uid);
CREATE TABLE IF NOT EXISTS employee_memory (
  uid TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  updated_at TEXT,
  organized_at TEXT,
  organized_chars INTEGER
);
CREATE TABLE IF NOT EXISTS employee_memory_history (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  at TEXT,
  content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_memory_history ON employee_memory_history(uid, seq);
CREATE TABLE IF NOT EXISTS employee_chats (
  uid TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  title TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_employee_chats_session ON employee_chats(session_id);
CREATE TABLE IF NOT EXISTS employee_mail (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  source TEXT NOT NULL,
  type TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  resource_version TEXT,
  title TEXT,
  summary TEXT NOT NULL,
  payload TEXT,
  wake_policy TEXT NOT NULL,
  requires_ack INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT,
  created_at TEXT,
  read_at TEXT,
  acked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_employee_mail_uid ON employee_mail(uid, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_employee_mail_dedupe ON employee_mail(uid, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS employee_document_folders (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  parent_folder_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  created_at TEXT,
  updated_at TEXT,
  UNIQUE(owner_uid, parent_folder_id, name_key)
);
CREATE INDEX IF NOT EXISTS idx_employee_document_folders_owner ON employee_document_folders(owner_uid, parent_folder_id);
CREATE TABLE IF NOT EXISTS employee_documents (
  id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  folder_id TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  title_key TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT,
  updated_at TEXT,
  UNIQUE(owner_uid, folder_id, title_key)
);
CREATE INDEX IF NOT EXISTS idx_employee_documents_owner ON employee_documents(owner_uid, folder_id);
CREATE TABLE IF NOT EXISTS employee_document_shares (
  document_id TEXT NOT NULL,
  employee_uid TEXT NOT NULL,
  shared_by_uid TEXT,
  shared_at TEXT,
  PRIMARY KEY (document_id, employee_uid)
);
CREATE INDEX IF NOT EXISTS idx_employee_document_shares_employee ON employee_document_shares(employee_uid, document_id);
CREATE TABLE IF NOT EXISTS employee_sessions (
  uid TEXT NOT NULL,
  session_id TEXT NOT NULL,
  PRIMARY KEY (uid, session_id)
);
CREATE INDEX IF NOT EXISTS idx_employee_sessions_session ON employee_sessions(session_id);
CREATE TABLE IF NOT EXISTS team_tools (
  tool_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  input_schema TEXT NOT NULL,
  risk TEXT NOT NULL,
  timeout_ms INTEGER,
  source TEXT,
  steps TEXT NOT NULL DEFAULT '[]',
  depth INTEGER NOT NULL DEFAULT 1,
  source_sha256 TEXT,
  status TEXT NOT NULL,
  proposed_by_uid TEXT,
  proposed_by_name TEXT,
  created_at TEXT,
  updated_at TEXT,
  published_at TEXT,
  published_by_uid TEXT,
  published_by_name TEXT,
  PRIMARY KEY (tool_id, version)
);
CREATE INDEX IF NOT EXISTS idx_team_tools_status ON team_tools(status, tool_id);
CREATE INDEX IF NOT EXISTS idx_team_tools_kind ON team_tools(kind, status);
CREATE TABLE IF NOT EXISTS team_tool_grants (
  tool_id TEXT NOT NULL,
  employee_uid TEXT NOT NULL,
  granted_by_uid TEXT,
  granted_by_name TEXT,
  granted_at TEXT,
  PRIMARY KEY (tool_id, employee_uid)
);
CREATE INDEX IF NOT EXISTS idx_team_tool_grants_employee ON team_tool_grants(employee_uid, tool_id);
CREATE TABLE IF NOT EXISTS team_tool_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tool_id TEXT NOT NULL,
  version INTEGER,
  kind TEXT,
  employee_uid TEXT,
  employee_name TEXT,
  session_id TEXT,
  task_id TEXT,
  caller_kind TEXT,
  status TEXT NOT NULL,
  input_keys TEXT,
  input_sha256 TEXT,
  summary TEXT,
  output TEXT,
  artifacts TEXT,
  steps TEXT,
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_team_tool_runs_tool ON team_tool_runs(tool_id, id);
CREATE INDEX IF NOT EXISTS idx_team_tool_runs_employee ON team_tool_runs(employee_uid, id);
`

function parseJson(text, code, message) {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new TeamError(code, `${message}: ${error.message}`)
  }
}

function employeeNameKey(name) {
  return String(name ?? '').trim().normalize('NFKC').toLowerCase()
}

function employeeModel(row) {
  if (!row.model) return null
  return parseJson(row.model, 'EMPLOYEE_INVALID', `employee ${row.uid} model is malformed`)
}

function employeeFromRow(row, roles = []) {
  return {
    uid: row.uid,
    name: row.name,
    roles,
    charter: row.charter,
    model: employeeModel(row),
    wake: {
      enabled: Boolean(row.wake_enabled),
      every_minutes: row.wake_every_minutes ?? 30,
    },
    dispatch_via_chat: Boolean(row.dispatch_via_chat),
    enabled: Boolean(row.enabled),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  }
}

function employeeMailFromRow(row) {
  if (!row) return null
  let payload = null
  if (row.payload) {
    try { payload = JSON.parse(row.payload) } catch { payload = null }
  }
  return {
    id: row.id,
    uid: row.uid,
    source: row.source,
    type: row.type,
    resourceType: row.resource_type ?? null,
    resourceId: row.resource_id ?? null,
    resourceVersion: row.resource_version ?? null,
    title: row.title ?? null,
    summary: row.summary,
    payload,
    wakePolicy: row.wake_policy,
    requiresAck: Boolean(row.requires_ack),
    dedupeKey: row.dedupe_key ?? null,
    createdAt: row.created_at ?? null,
    readAt: row.read_at ?? null,
    ackedAt: row.acked_at ?? null,
  }
}

function documentFolderFromRow(row) {
  if (!row) return null
  return {
    id: row.id,
    ownerUid: row.owner_uid,
    parentFolderId: row.parent_folder_id ?? '',
    name: row.name,
    nameKey: row.name_key,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  }
}

function documentFromRow(row) {
  if (!row) return null
  const document = {
    id: row.id,
    ownerUid: row.owner_uid,
    folderId: row.folder_id ?? '',
    title: row.title,
    titleKey: row.title_key,
    version: row.version ?? 1,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  }
  if (Object.hasOwn(row, 'content')) document.content = row.content ?? ''
  if (Object.hasOwn(row, 'content_chars')) document.contentChars = row.content_chars ?? 0
  if (Object.hasOwn(row, 'excerpt')) document.excerpt = row.excerpt ?? ''
  if (Object.hasOwn(row, 'shared_at')) document.sharedAt = row.shared_at ?? null
  if (Object.hasOwn(row, 'shared_by_uid')) document.sharedByUid = row.shared_by_uid ?? null
  return document
}

function documentShareFromRow(row) {
  if (!row) return null
  return {
    documentId: row.document_id,
    ownerUid: row.owner_uid,
    employeeUid: row.employee_uid,
    sharedByUid: row.shared_by_uid ?? null,
    sharedAt: row.shared_at ?? null,
    title: row.title ?? null,
  }
}

function allocateReadableId(db, { table, prefix, metaKey }) {
  const meta = db.prepare('SELECT value FROM ledger_meta WHERE key = ?').get(metaKey)
  let nextNumber = meta ? Number(meta.value) : 1
  if (!Number.isInteger(nextNumber) || nextNumber < 1) nextNumber = 1
  const maxRow = db.prepare(`SELECT MAX(CAST(substr(id, 2) AS INTEGER)) AS max FROM ${table}`).get()
  nextNumber = Math.max(nextNumber, Number(maxRow?.max ?? 0) + 1)
  db.prepare('INSERT INTO ledger_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(metaKey, String(nextNumber + 1))
  return `${prefix}${String(nextNumber).padStart(4, '0')}`
}

function toolVersionFromRow(row) {
  if (!row) return null
  return {
    tool_id: row.tool_id,
    version: row.version,
    kind: row.kind,
    name: row.name,
    description: row.description,
    input_schema: parseJson(row.input_schema, 'TOOL_INVALID', `tool ${row.tool_id} v${row.version} input_schema is malformed`),
    risk: row.risk,
    timeout_ms: row.timeout_ms ?? null,
    source: row.source ?? null,
    steps: row.steps ? parseJson(row.steps, 'TOOL_INVALID', `tool ${row.tool_id} v${row.version} steps are malformed`) : [],
    depth: row.depth ?? 1,
    source_sha256: row.source_sha256 ?? null,
    status: row.status,
    proposed_by_uid: row.proposed_by_uid ?? null,
    proposed_by_name: row.proposed_by_name ?? null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
    published_at: row.published_at ?? null,
    published_by_uid: row.published_by_uid ?? null,
    published_by_name: row.published_by_name ?? null,
  }
}

function toolGrantFromRow(row) {
  return {
    tool_id: row.tool_id,
    employee_uid: row.employee_uid,
    granted_by_uid: row.granted_by_uid ?? null,
    granted_by_name: row.granted_by_name ?? null,
    granted_at: row.granted_at ?? null,
  }
}

function toolRunFromRow(row) {
  if (!row) return null
  const parse = (value, fallback) => {
    if (!value) return fallback
    try { return JSON.parse(value) } catch { return fallback }
  }
  return {
    id: row.id,
    tool_id: row.tool_id,
    version: row.version ?? null,
    kind: row.kind ?? null,
    employee_uid: row.employee_uid ?? null,
    employee_name: row.employee_name ?? null,
    session_id: row.session_id ?? null,
    task_id: row.task_id ?? null,
    caller_kind: row.caller_kind ?? null,
    status: row.status,
    input_keys: parse(row.input_keys, []),
    input_sha256: row.input_sha256 ?? null,
    summary: row.summary ?? null,
    output: row.output ?? null,
    artifacts: parse(row.artifacts, []),
    steps: parse(row.steps, []),
    error: row.error ?? null,
    started_at: row.started_at ?? null,
    finished_at: row.finished_at ?? null,
    duration_ms: row.duration_ms ?? null,
  }
}

function writeLedgerRow(db, table, values, { insertOnly = false, keyColumns = [] } = {}) {
  const columns = Object.keys(values)
  const placeholders = columns.map(() => '?').join(', ')
  let sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`
  if (!insertOnly && keyColumns.length > 0) {
    const updates = columns
      .filter(column => !keyColumns.includes(column))
      .map(column => `${column} = excluded.${column}`)
      .join(', ')
    sql += ` ON CONFLICT(${keyColumns.join(', ')}) DO UPDATE SET ${updates}`
  }
  return db.prepare(sql).run(...columns.map(column => values[column]))
}

export class SqliteLedger {
  constructor(root) {
    this.root = path.resolve(root)
    this.dir = path.join(this.root, '.super-team')
    this.file = path.join(this.dir, 'ledger.sqlite')
  }

  async exists() {
    try {
      await fs.access(this.file)
      return true
    } catch (error) {
      if (error?.code === 'ENOENT') return false
      throw error
    }
  }

  async _withDb(fn) {
    await fs.mkdir(this.dir, { recursive: true })
    const db = new DatabaseSync(this.file)
    try {
      db.exec('PRAGMA journal_mode=WAL')
      db.exec('PRAGMA synchronous=NORMAL')
      db.exec('PRAGMA busy_timeout=5000')
      const legacyToolColumns = db.prepare('PRAGMA table_info(team_tools)').all().map(row => row.name)
      const legacyRunColumns = db.prepare('PRAGMA table_info(team_tool_runs)').all().map(row => row.name)
      if ((legacyToolColumns.length > 0 && !legacyToolColumns.includes('kind'))
        || (legacyRunColumns.length > 0 && !legacyRunColumns.includes('kind'))) {
        for (const table of ['team_tools', 'team_tool_grants', 'team_tool_runs', 'team_pipelines', 'team_pipeline_grants', 'team_pipeline_runs']) {
          db.exec(`DROP TABLE IF EXISTS ${table}`)
        }
      } else {
        for (const table of ['team_pipelines', 'team_pipeline_grants', 'team_pipeline_runs']) {
          db.exec(`DROP TABLE IF EXISTS ${table}`)
        }
      }
      db.exec(SCHEMA)
      const employeeColumns = db.prepare('PRAGMA table_info(employees)').all().map(row => row.name)
      if (employeeColumns.length > 0 && !employeeColumns.includes('dispatch_via_chat')) {
        db.exec('ALTER TABLE employees ADD COLUMN dispatch_via_chat INTEGER NOT NULL DEFAULT 0')
      }
      db.exec('DROP TABLE IF EXISTS employee_inbox')
      db.prepare("INSERT INTO ledger_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(String(LEDGER_SCHEMA_VERSION))
      return await fn(db)
    } finally {
      db.close()
    }
  }

  async _writeTransaction(fn) {
    return this._withDb(db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = fn(db)
        db.exec('COMMIT')
        return result
      } catch (error) {
        try { db.exec('ROLLBACK') } catch {}
        throw error
      }
    })
  }

  async _withReadDb(fn, fallback) {
    if (!(await this.exists())) return fallback
    return this._withDb(fn)
  }

  async readTask(taskId) {
    return this._withReadDb(db => {
      const row = db.prepare('SELECT data FROM tasks WHERE id = ?').get(taskId)
      if (!row) return null
      const task = parseJson(row.data, 'TASK_INVALID', `task ${taskId} metadata is malformed`)
      task.history = db.prepare('SELECT data FROM task_history WHERE task_id = ? ORDER BY seq').all(taskId)
        .map(item => parseJson(item.data, 'TASK_HISTORY_INVALID', `task ${taskId} history is malformed`))
      return task
    }, null)
  }

  _readEmployeeRoles(db) {
    const roles = new Map()
    for (const row of db.prepare('SELECT uid, role_id FROM employee_roles ORDER BY uid, role_id').all()) {
      const list = roles.get(row.uid) ?? []
      list.push(row.role_id)
      roles.set(row.uid, list)
    }
    return roles
  }

  async readEmployee(uid) {
    return this._withReadDb(db => {
      const row = db.prepare('SELECT * FROM employees WHERE uid = ?').get(uid)
      if (!row) return null
      const roles = db.prepare('SELECT role_id FROM employee_roles WHERE uid = ? ORDER BY role_id').all(uid).map(item => item.role_id)
      return employeeFromRow(row, roles)
    }, null)
  }

  async readAllEmployees() {
    return this._withReadDb(db => {
      const roles = this._readEmployeeRoles(db)
      return db.prepare('SELECT * FROM employees ORDER BY CAST(substr(uid, 2) AS INTEGER)').all()
        .map(row => employeeFromRow(row, roles.get(row.uid) ?? []))
    }, [])
  }

  async createEmployee(input, { memoryContent = '' } = {}) {
    const result = await this._writeTransaction(db => {
      const meta = db.prepare("SELECT value FROM ledger_meta WHERE key = 'next_employee_number'").get()
      let nextNumber = meta ? Number(meta.value) : 1
      if (!Number.isInteger(nextNumber) || nextNumber < 1) nextNumber = 1
      const maxRow = db.prepare("SELECT MAX(CAST(substr(uid, 2) AS INTEGER)) AS max FROM employees").get()
      nextNumber = Math.max(nextNumber, Number(maxRow?.max ?? 0) + 1)
      const key = employeeNameKey(input.name)
      if (db.prepare('SELECT 1 AS found FROM employees WHERE name_key = ?').get(key)) {
        throw new TeamError('EMPLOYEE_NAME_IN_USE', `employee name ${JSON.stringify(input.name)} is already used in this project`)
      }
      const uid = `E${String(nextNumber).padStart(4, '0')}`
      const at = input.createdAt ?? new Date().toISOString()
      writeLedgerRow(db, 'employees', {
        uid,
        name: input.name,
        name_key: key,
        charter: input.charter,
        model: input.model ? JSON.stringify(input.model) : null,
        wake_enabled: input.wake?.enabled ? 1 : 0,
        wake_every_minutes: input.wake?.every_minutes ?? 30,
        dispatch_via_chat: input.dispatch_via_chat === true ? 1 : 0,
        enabled: input.enabled === false ? 0 : 1,
        created_at: at,
        updated_at: input.updatedAt ?? at,
      }, { insertOnly: true })
      const insertRole = db.prepare('INSERT INTO employee_roles (uid, role_id) VALUES (?, ?)')
      for (const roleId of input.roles ?? []) insertRole.run(uid, roleId)
      const initialMemory = typeof memoryContent === 'function' ? memoryContent(uid) : memoryContent
      db.prepare('INSERT INTO employee_memory (uid, content, updated_at) VALUES (?, ?, ?)').run(uid, initialMemory, at)
      db.prepare("INSERT INTO ledger_meta (key, value) VALUES ('next_employee_number', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(String(nextNumber + 1))
      db.prepare("INSERT OR REPLACE INTO ledger_meta (key, value) VALUES ('schema_version', ?)").run(String(LEDGER_SCHEMA_VERSION))
      return uid
    })
    bumpDataVersion(this.root)
    return this.readEmployee(result)
  }

  async saveEmployee(employee) {
    const result = await this._writeTransaction(db => {
      const existing = db.prepare('SELECT * FROM employees WHERE uid = ?').get(employee.uid)
      if (!existing) throw new TeamError('EMPLOYEE_NOT_FOUND', `no employee ${employee.uid}`)
      const key = employeeNameKey(employee.name)
      const conflict = db.prepare('SELECT uid FROM employees WHERE name_key = ? AND uid <> ?').get(key, employee.uid)
      if (conflict) throw new TeamError('EMPLOYEE_NAME_IN_USE', `employee name ${JSON.stringify(employee.name)} is already used by ${conflict.uid}`)
      writeLedgerRow(db, 'employees', {
        uid: employee.uid,
        name: employee.name,
        name_key: key,
        charter: employee.charter,
        model: employee.model ? JSON.stringify(employee.model) : null,
        wake_enabled: employee.wake?.enabled ? 1 : 0,
        wake_every_minutes: employee.wake?.every_minutes ?? 30,
        dispatch_via_chat: employee.dispatch_via_chat === true ? 1 : 0,
        enabled: employee.enabled === false ? 0 : 1,
        updated_at: employee.updatedAt ?? new Date().toISOString(),
      }, { keyColumns: ['uid'] })
      db.prepare('DELETE FROM employee_roles WHERE uid = ?').run(employee.uid)
      const insertRole = db.prepare('INSERT INTO employee_roles (uid, role_id) VALUES (?, ?)')
      for (const roleId of employee.roles ?? []) insertRole.run(employee.uid, roleId)
      return employee.uid
    })
    bumpDataVersion(this.root)
    return this.readEmployee(result)
  }

  async readEmployeeMemory(uid) {
    return this._withReadDb(db => {
      const row = db.prepare('SELECT content, updated_at, organized_at, organized_chars FROM employee_memory WHERE uid = ?').get(uid)
      if (!row) return null
      return {
        content: row.content,
        updatedAt: row.updated_at ?? null,
        organizedAt: row.organized_at ?? null,
        organizedChars: row.organized_chars ?? null,
      }
    }, null)
  }

  async appendEmployeeMemory(uid, text) {
    const result = await this._writeTransaction(db => {
      const row = db.prepare('SELECT content FROM employee_memory WHERE uid = ?').get(uid)
      if (!row) throw new TeamError('EMPLOYEE_NOT_FOUND', `employee ${uid} has no memory row`)
      const at = new Date().toISOString()
      db.prepare('UPDATE employee_memory SET content = ?, updated_at = ? WHERE uid = ?').run(`${row.content}${text}`, at, uid)
      return at
    })
    bumpDataVersion(this.root)
    return result
  }

  async replaceEmployeeMemory(uid, content, { historyLimit = 5, organized = true } = {}) {
    const result = await this._writeTransaction(db => {
      const row = db.prepare('SELECT content FROM employee_memory WHERE uid = ?').get(uid)
      if (!row) throw new TeamError('EMPLOYEE_NOT_FOUND', `employee ${uid} has no memory row`)
      const at = new Date().toISOString()
      if (row.content && row.content !== content) {
        db.prepare('INSERT INTO employee_memory_history (uid, at, content) VALUES (?, ?, ?)').run(uid, at, row.content)
        const excess = db.prepare('SELECT seq FROM employee_memory_history WHERE uid = ? ORDER BY seq DESC LIMIT -1 OFFSET ?').all(uid, historyLimit)
        const remove = db.prepare('DELETE FROM employee_memory_history WHERE seq = ?')
        for (const item of excess) remove.run(item.seq)
      }
      db.prepare('UPDATE employee_memory SET content = ?, updated_at = ?, organized_at = ?, organized_chars = ? WHERE uid = ?')
        .run(content, at, organized ? at : row.organized_at ?? null, organized ? content.length : row.organized_chars ?? null, uid)
      return { at, beforeChars: row.content.length, chars: content.length }
    })
    bumpDataVersion(this.root)
    return result
  }

  async readEmployeeMemoryHistory(uid) {
    return this._withReadDb(db => db.prepare('SELECT seq, at, content FROM employee_memory_history WHERE uid = ? ORDER BY seq').all(uid), [])
  }

  async importEmployeeMemoryHistory(uid, entries) {
    if (!Array.isArray(entries) || entries.length === 0) return 0
    const result = await this._writeTransaction(db => {
      const existing = new Set(db.prepare('SELECT content FROM employee_memory_history WHERE uid = ?').all(uid).map(row => row.content))
      let inserted = 0
      const insert = db.prepare('INSERT INTO employee_memory_history (uid, at, content) VALUES (?, ?, ?)')
      for (const entry of entries) {
        if (typeof entry?.content !== 'string' || existing.has(entry.content)) continue
        insert.run(uid, entry.at ?? null, entry.content)
        existing.add(entry.content)
        inserted += 1
      }
      return inserted
    })
    if (result > 0) bumpDataVersion(this.root)
    return result
  }

  async markEmployeeMemoryOrganized(uid, at, chars) {
    const result = await this._writeTransaction(db => {
      db.prepare('UPDATE employee_memory SET organized_at = ?, organized_chars = ? WHERE uid = ?').run(at ?? null, Number.isFinite(chars) ? chars : null, uid)
      return true
    })
    bumpDataVersion(this.root)
    return result
  }

  async readEmployeeChat(uid) {
    return this._withReadDb(db => {
      const row = db.prepare('SELECT * FROM employee_chats WHERE uid = ?').get(uid)
      if (!row) return null
      return {
        uid: row.uid,
        sessionId: row.session_id,
        title: row.title ?? '',
        createdAt: row.created_at ?? null,
        updatedAt: row.updated_at ?? null,
      }
    }, null)
  }

  async readAllEmployeeChats() {
    return this._withReadDb(db => db.prepare('SELECT * FROM employee_chats ORDER BY uid').all().map(row => ({
      uid: row.uid,
      sessionId: row.session_id,
      title: row.title ?? '',
      createdAt: row.created_at ?? null,
      updatedAt: row.updated_at ?? null,
    })), [])
  }

  async saveEmployeeChat(chat) {
    const result = await this._writeTransaction(db => {
      db.prepare('INSERT INTO employee_chats (uid, session_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(uid) DO UPDATE SET session_id = excluded.session_id, title = excluded.title, created_at = excluded.created_at, updated_at = excluded.updated_at')
        .run(chat.uid, chat.sessionId, chat.title, chat.createdAt ?? null, chat.updatedAt ?? null)
      return chat
    })
    bumpDataVersion(this.root)
    return result
  }

  async readEmployeeMail(uid) {
    return this._withReadDb(db => db.prepare('SELECT * FROM employee_mail WHERE uid = ? ORDER BY created_at, id').all(uid)
      .map(employeeMailFromRow), [])
  }

  async readAllEmployeeMail() {
    return this._withReadDb(db => db.prepare('SELECT * FROM employee_mail ORDER BY created_at DESC, id DESC').all()
      .map(employeeMailFromRow), [])
  }

  async addEmployeeMail(uid, mail) {
    const result = await this._writeTransaction(db => {
      if (mail.dedupeKey) {
        const existing = db.prepare('SELECT * FROM employee_mail WHERE uid = ? AND dedupe_key = ?').get(uid, mail.dedupeKey)
        if (existing) return employeeMailFromRow(existing)
      }
      writeLedgerRow(db, 'employee_mail', {
        id: mail.id,
        uid,
        source: mail.source,
        type: mail.type,
        resource_type: mail.resourceType ?? null,
        resource_id: mail.resourceId ?? null,
        resource_version: mail.resourceVersion ?? null,
        title: mail.title ?? null,
        summary: mail.summary,
        payload: mail.payload === undefined || mail.payload === null ? null : JSON.stringify(mail.payload),
        wake_policy: mail.wakePolicy,
        requires_ack: mail.requiresAck ? 1 : 0,
        dedupe_key: mail.dedupeKey ?? null,
        created_at: mail.createdAt ?? null,
        read_at: mail.readAt ?? null,
        acked_at: mail.ackedAt ?? null,
      }, { insertOnly: true })
      return employeeMailFromRow(db.prepare('SELECT * FROM employee_mail WHERE id = ?').get(mail.id))
    })
    bumpDataVersion(this.root)
    return result
  }

  async markEmployeeMailRead(uid, mailId, at) {
    const result = await this._writeTransaction(db => {
      db.prepare('UPDATE employee_mail SET read_at = COALESCE(read_at, ?) WHERE uid = ? AND id = ?').run(at, uid, mailId)
      return employeeMailFromRow(db.prepare('SELECT * FROM employee_mail WHERE uid = ? AND id = ?').get(uid, mailId))
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async markEmployeeMailAcked(uid, mailId, at) {
    const result = await this._writeTransaction(db => {
      db.prepare('UPDATE employee_mail SET read_at = COALESCE(read_at, ?), acked_at = COALESCE(acked_at, ?) WHERE uid = ? AND id = ?').run(at, at, uid, mailId)
      return employeeMailFromRow(db.prepare('SELECT * FROM employee_mail WHERE uid = ? AND id = ?').get(uid, mailId))
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async readDocumentFolders(ownerUid = null) {
    return this._withReadDb(db => {
      const rows = ownerUid === null || ownerUid === undefined
        ? db.prepare('SELECT * FROM employee_document_folders ORDER BY owner_uid, parent_folder_id, name_key, id').all()
        : db.prepare('SELECT * FROM employee_document_folders WHERE owner_uid = ? ORDER BY parent_folder_id, name_key, id').all(ownerUid)
      return rows.map(documentFolderFromRow)
    }, [])
  }

  async readDocumentFolder(folderId) {
    return this._withReadDb(db => documentFolderFromRow(
      db.prepare('SELECT * FROM employee_document_folders WHERE id = ?').get(folderId),
    ), null)
  }

  async createDocumentFolder(folder) {
    const result = await this._writeTransaction(db => {
      const conflict = db.prepare('SELECT id FROM employee_document_folders WHERE owner_uid = ? AND parent_folder_id = ? AND name_key = ?')
        .get(folder.ownerUid, folder.parentFolderId ?? '', folder.nameKey)
      if (conflict) {
        throw new TeamError('DOCUMENT_FOLDER_NAME_IN_USE', `folder ${JSON.stringify(folder.name)} already exists in this folder`)
      }
      const id = allocateReadableId(db, {
        table: 'employee_document_folders',
        prefix: 'F',
        metaKey: 'next_document_folder_number',
      })
      writeLedgerRow(db, 'employee_document_folders', {
        id,
        owner_uid: folder.ownerUid,
        parent_folder_id: folder.parentFolderId ?? '',
        name: folder.name,
        name_key: folder.nameKey,
        created_at: folder.createdAt ?? null,
        updated_at: folder.updatedAt ?? folder.createdAt ?? null,
      }, { insertOnly: true })
      return documentFolderFromRow(db.prepare('SELECT * FROM employee_document_folders WHERE id = ?').get(id))
    })
    bumpDataVersion(this.root)
    return result
  }

  async saveDocumentFolder(folder) {
    const result = await this._writeTransaction(db => {
      const existing = db.prepare('SELECT * FROM employee_document_folders WHERE id = ?').get(folder.id)
      if (!existing) return null
      const conflict = db.prepare('SELECT id FROM employee_document_folders WHERE owner_uid = ? AND parent_folder_id = ? AND name_key = ? AND id <> ?')
        .get(existing.owner_uid, folder.parentFolderId ?? '', folder.nameKey, folder.id)
      if (conflict) {
        throw new TeamError('DOCUMENT_FOLDER_NAME_IN_USE', `folder ${JSON.stringify(folder.name)} already exists in this folder`)
      }
      db.prepare('UPDATE employee_document_folders SET parent_folder_id = ?, name = ?, name_key = ?, updated_at = ? WHERE id = ?')
        .run(folder.parentFolderId ?? '', folder.name, folder.nameKey, folder.updatedAt ?? null, folder.id)
      return documentFolderFromRow(db.prepare('SELECT * FROM employee_document_folders WHERE id = ?').get(folder.id))
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async deleteDocumentFolder(folderId) {
    const result = await this._writeTransaction(db => {
      const existing = db.prepare('SELECT * FROM employee_document_folders WHERE id = ?').get(folderId)
      if (!existing) return null
      const child = db.prepare('SELECT 1 AS found FROM employee_document_folders WHERE owner_uid = ? AND parent_folder_id = ? LIMIT 1')
        .get(existing.owner_uid, folderId)
      const document = db.prepare('SELECT 1 AS found FROM employee_documents WHERE owner_uid = ? AND folder_id = ? LIMIT 1')
        .get(existing.owner_uid, folderId)
      if (child || document) {
        throw new TeamError('DOCUMENT_FOLDER_NOT_EMPTY', `folder ${folderId} is not empty; move or delete its contents first`)
      }
      db.prepare('DELETE FROM employee_document_folders WHERE id = ?').run(folderId)
      return documentFolderFromRow(existing)
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async readDocumentSummaries({ ownerUid = null, folderId = null } = {}) {
    return this._withReadDb(db => {
      const conditions = []
      const params = []
      if (ownerUid !== null && ownerUid !== undefined) {
        conditions.push('owner_uid = ?')
        params.push(ownerUid)
      }
      if (folderId !== null && folderId !== undefined) {
        conditions.push('folder_id = ?')
        params.push(folderId)
      }
      const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
      const sql = `SELECT id, owner_uid, folder_id, title, title_key, version, length(content) AS content_chars, substr(content, 1, 300) AS excerpt, created_at, updated_at FROM employee_documents${where} ORDER BY owner_uid, folder_id, title_key, id`
      return db.prepare(sql).all(...params).map(documentFromRow)
    }, [])
  }

  async readSharedDocumentSummaries(employeeUid) {
    return this._withReadDb(db => db.prepare(
      `SELECT d.id, d.owner_uid, d.folder_id, d.title, d.title_key, d.version,
              length(d.content) AS content_chars, substr(d.content, 1, 300) AS excerpt,
              d.created_at, d.updated_at, s.shared_by_uid, s.shared_at
         FROM employee_document_shares s
         JOIN employee_documents d ON d.id = s.document_id
        WHERE s.employee_uid = ?
        ORDER BY d.owner_uid, d.folder_id, d.title_key, d.id`,
    ).all(employeeUid).map(documentFromRow), [])
  }

  async readDocument(documentId) {
    return this._withReadDb(db => documentFromRow(
      db.prepare('SELECT *, length(content) AS content_chars FROM employee_documents WHERE id = ?').get(documentId),
    ), null)
  }

  async createDocument(document) {
    const result = await this._writeTransaction(db => {
      const conflict = db.prepare('SELECT id FROM employee_documents WHERE owner_uid = ? AND folder_id = ? AND title_key = ?')
        .get(document.ownerUid, document.folderId ?? '', document.titleKey)
      if (conflict) {
        throw new TeamError('DOCUMENT_TITLE_IN_USE', `document ${JSON.stringify(document.title)} already exists in this folder`)
      }
      const id = allocateReadableId(db, {
        table: 'employee_documents',
        prefix: 'D',
        metaKey: 'next_document_number',
      })
      writeLedgerRow(db, 'employee_documents', {
        id,
        owner_uid: document.ownerUid,
        folder_id: document.folderId ?? '',
        title: document.title,
        title_key: document.titleKey,
        content: document.content ?? '',
        version: 1,
        created_at: document.createdAt ?? null,
        updated_at: document.updatedAt ?? document.createdAt ?? null,
      }, { insertOnly: true })
      return documentFromRow(db.prepare('SELECT *, length(content) AS content_chars FROM employee_documents WHERE id = ?').get(id))
    })
    bumpDataVersion(this.root)
    return result
  }

  async updateDocument(documentId, fields) {
    const result = await this._writeTransaction(db => {
      const existing = db.prepare('SELECT * FROM employee_documents WHERE id = ?').get(documentId)
      if (!existing) return null
      const conflict = db.prepare('SELECT id FROM employee_documents WHERE owner_uid = ? AND folder_id = ? AND title_key = ? AND id <> ?')
        .get(existing.owner_uid, fields.folderId ?? '', fields.titleKey, documentId)
      if (conflict) {
        throw new TeamError('DOCUMENT_TITLE_IN_USE', `document ${JSON.stringify(fields.title)} already exists in this folder`)
      }
      const version = (existing.version ?? 1) + 1
      db.prepare('UPDATE employee_documents SET folder_id = ?, title = ?, title_key = ?, content = ?, version = ?, updated_at = ? WHERE id = ?')
        .run(fields.folderId ?? '', fields.title, fields.titleKey, fields.content ?? '', version, fields.updatedAt ?? null, documentId)
      return documentFromRow(db.prepare('SELECT *, length(content) AS content_chars FROM employee_documents WHERE id = ?').get(documentId))
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async deleteDocument(documentId) {
    const result = await this._writeTransaction(db => {
      const existing = db.prepare('SELECT * FROM employee_documents WHERE id = ?').get(documentId)
      if (!existing) return null
      db.prepare('DELETE FROM employee_document_shares WHERE document_id = ?').run(documentId)
      db.prepare('DELETE FROM employee_documents WHERE id = ?').run(documentId)
      return documentFromRow(existing)
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async readDocumentShares({ documentId = null, ownerUid = null } = {}) {
    return this._withReadDb(db => {
      const conditions = []
      const params = []
      if (documentId !== null && documentId !== undefined) {
        conditions.push('s.document_id = ?')
        params.push(documentId)
      }
      if (ownerUid !== null && ownerUid !== undefined) {
        conditions.push('d.owner_uid = ?')
        params.push(ownerUid)
      }
      const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : ''
      const sql = `SELECT s.document_id, s.employee_uid, s.shared_by_uid, s.shared_at, d.owner_uid, d.title
                     FROM employee_document_shares s
                     JOIN employee_documents d ON d.id = s.document_id${where}
                    ORDER BY s.document_id, s.employee_uid`
      return db.prepare(sql).all(...params).map(documentShareFromRow)
    }, [])
  }

  async replaceDocumentShares(documentId, employeeUids, { sharedByUid = null, at = null } = {}) {
    const result = await this._writeTransaction(db => {
      const existing = db.prepare('SELECT employee_uid, shared_by_uid, shared_at FROM employee_document_shares WHERE document_id = ?').all(documentId)
      const existingUids = existing.map(row => row.employee_uid)
      const wanted = [...new Set(employeeUids)]
      const wantedSet = new Set(wanted)
      const existingSet = new Set(existingUids)
      const added = wanted.filter(uid => !existingSet.has(uid))
      const removed = existingUids.filter(uid => !wantedSet.has(uid))
      for (const uid of removed) {
        db.prepare('DELETE FROM employee_document_shares WHERE document_id = ? AND employee_uid = ?').run(documentId, uid)
      }
      for (const uid of added) {
        db.prepare('INSERT OR IGNORE INTO employee_document_shares (document_id, employee_uid, shared_by_uid, shared_at) VALUES (?, ?, ?, ?)')
          .run(documentId, uid, sharedByUid, at)
      }
      const shares = db.prepare('SELECT employee_uid, shared_by_uid, shared_at FROM employee_document_shares WHERE document_id = ? ORDER BY employee_uid')
        .all(documentId)
        .map(row => ({
          documentId,
          employeeUid: row.employee_uid,
          sharedByUid: row.shared_by_uid ?? null,
          sharedAt: row.shared_at ?? null,
        }))
      return { added, removed, shares }
    })
    if (result.added.length > 0 || result.removed.length > 0) bumpDataVersion(this.root)
    return result
  }

  async readEmployeeSessions() {
    return this._withReadDb(db => {
      const result = {}
      for (const row of db.prepare('SELECT uid, session_id FROM employee_sessions ORDER BY uid').all()) {
        const list = result[row.uid] ?? (result[row.uid] = [])
        list.push(row.session_id)
      }
      return result
    }, {})
  }

  async rememberEmployeeSession(uid, sessionId) {
    await this._writeTransaction(db => {
      db.prepare('INSERT OR IGNORE INTO employee_sessions (uid, session_id) VALUES (?, ?)').run(uid, sessionId)
    })
    bumpDataVersion(this.root)
  }

  async readAllTasks() {
    return this._withReadDb(db => {
      const rows = db.prepare('SELECT id, data FROM tasks ORDER BY CAST(substr(id, 2) AS INTEGER)').all()
      const historyRows = db.prepare('SELECT task_id, data FROM task_history ORDER BY task_id, seq').all()
      const histories = new Map()
      for (const row of historyRows) {
        const entry = parseJson(row.data, 'TASK_HISTORY_INVALID', `task ${row.task_id} history is malformed`)
        const list = histories.get(row.task_id) ?? []
        list.push(entry)
        histories.set(row.task_id, list)
      }
      return rows.map(row => {
        const task = parseJson(row.data, 'TASK_INVALID', `task ${row.id} metadata is malformed`)
        task.history = histories.get(row.id) ?? []
        return task
      })
    }, [])
  }

  async saveTasks(tasks, { schemaVersion = 3 } = {}) {
    if (!Array.isArray(tasks) || tasks.length === 0) return
    const result = await this._writeTransaction(db => {
      const upsertTask = db.prepare(`
        INSERT INTO tasks (id, revision, status, type, assignee_role, reporter_role, version_id, version_gate, updated_at, data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          revision = excluded.revision,
          status = excluded.status,
          type = excluded.type,
          assignee_role = excluded.assignee_role,
          reporter_role = excluded.reporter_role,
          version_id = excluded.version_id,
          version_gate = excluded.version_gate,
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      const clearHistory = db.prepare('DELETE FROM task_history WHERE task_id = ?')
      const insertHistory = db.prepare('INSERT INTO task_history (task_id, seq, at, role, outcome, data) VALUES (?, ?, ?, ?, ?, ?)')
      for (const task of tasks) {
        const { history, results, schemaVersion: ignoredSchema, ...meta } = task
        const data = JSON.stringify({ schemaVersion, ...meta })
        upsertTask.run(
          task.id,
          task.revision,
          task.status,
          task.type ?? null,
          task.assignee_role ?? null,
          task.reporter_role ?? null,
          task.version_id ?? null,
          task.version_gate ? 1 : 0,
          task.updatedAt ?? null,
          data,
        )
        clearHistory.run(task.id)
        const entries = Array.isArray(history) ? history : []
        for (let index = 0; index < entries.length; index += 1) {
          const entry = entries[index]
          insertHistory.run(
            task.id,
            index,
            entry?.at ?? null,
            entry?.role ?? null,
            entry?.outcome ?? null,
            JSON.stringify(entry),
          )
        }
      }
    })
    bumpDataVersion(this.root)
    return result
  }

  async readTaskComments(taskId) {
    return this._withReadDb(db => db.prepare('SELECT data FROM task_comments WHERE task_id = ? ORDER BY seq').all(taskId)
      .map(row => parseJson(row.data, 'TICKET_COMMENTS_INVALID', `task ${taskId} comments are malformed`))
      .filter(entry => entry && typeof entry === 'object' && typeof entry.content === 'string'), [])
  }

  async appendTaskComment(taskId, entry) {
    return this._withDb(db => {
      db.prepare('INSERT INTO task_comments (task_id, comment_id, created_at, data) VALUES (?, ?, ?, ?)')
        .run(taskId, entry?.id ?? null, entry?.created_at ?? null, JSON.stringify(entry))
    })
  }

  async readVersion(versionId) {
    return this._withReadDb(db => {
      const row = db.prepare('SELECT data FROM versions WHERE id = ?').get(versionId)
      return row ? parseJson(row.data, 'VERSION_INVALID', `version ${versionId} is malformed`) : null
    }, null)
  }

  async readAllVersions() {
    return this._withReadDb(db => db.prepare('SELECT data FROM versions ORDER BY CAST(substr(id, 2) AS INTEGER)').all()
      .map(row => parseJson(row.data, 'VERSION_INVALID', 'version data is malformed')), [])
  }

  async versionNumberFloor() {
    return this._withReadDb(db => {
      const row = db.prepare("SELECT value FROM ledger_meta WHERE key = 'next_version_number'").get()
      const value = Number(row?.value ?? 1)
      return Number.isInteger(value) && value >= 1 ? value : 1
    }, 1)
  }

  async writeVersion(version) {
    return this._withDb(db => {
      db.prepare(`
        INSERT INTO versions (id, revision, status, updated_at, data)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          revision = excluded.revision,
          status = excluded.status,
          updated_at = excluded.updated_at,
          data = excluded.data
      `).run(version.id, version.revision ?? null, version.status ?? null, version.updated_at ?? null, JSON.stringify(version))
    })
  }

  async cleanupVersion(versionId, event) {
    const result = await this._writeTransaction(db => {
      const row = db.prepare('SELECT data FROM versions WHERE id = ?').get(versionId)
      if (!row) return false
      const number = Number(String(versionId).slice(1))
      db.prepare('DELETE FROM versions WHERE id = ?').run(versionId)
      if (Number.isInteger(number) && number > 0) {
        const meta = db.prepare("SELECT value FROM ledger_meta WHERE key = 'next_version_number'").get()
        const current = Number(meta?.value ?? 1)
        const reserved = Number.isInteger(current) && current >= 1 ? current : 1
        db.prepare("INSERT INTO ledger_meta (key, value) VALUES ('next_version_number', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
          .run(String(Math.max(reserved, number + 1)))
      }
      if (event) {
        db.prepare('INSERT INTO events (at, event, task_id, role, data) VALUES (?, ?, ?, ?, ?)')
          .run(event?.at ?? null, event?.event ?? null, event?.taskId ?? null, event?.role ?? null, JSON.stringify(event))
      }
      return true
    })
    if (result) bumpDataVersion(this.root)
    return result
  }

  async appendEvent(event) {
    return this._withDb(db => {
      db.prepare('INSERT INTO events (at, event, task_id, role, data) VALUES (?, ?, ?, ?, ?)')
        .run(event?.at ?? null, event?.event ?? null, event?.taskId ?? null, event?.role ?? null, JSON.stringify(event))
    })
  }

  async readEvents() {
    return this._withReadDb(db => db.prepare('SELECT data FROM events ORDER BY seq').all()
      .map(row => parseJson(row.data, 'LEDGER_INVALID', 'event data is malformed')), [])
  }

  async listToolVersions() {
    return this._withReadDb(db => db.prepare('SELECT * FROM team_tools ORDER BY tool_id, version DESC').all()
      .map(toolVersionFromRow), [])
  }

  async getToolVersion(toolId, version) {
    return this._withReadDb(db => toolVersionFromRow(db.prepare('SELECT * FROM team_tools WHERE tool_id = ? AND version = ?').get(toolId, version)), null)
  }

  async saveToolVersion(tool, { insertOnly = false } = {}) {
    const result = await this._writeTransaction(db => writeLedgerRow(db, 'team_tools', tool, {
      insertOnly,
      keyColumns: ['tool_id', 'version'],
    }))
    bumpDataVersion(this.root)
    return tool
  }

  async deleteToolDraft(toolId, version) {
    return this._withDb(db => db.prepare("DELETE FROM team_tools WHERE tool_id = ? AND version = ? AND status = 'draft'").run(toolId, version))
  }

  async publishToolVersion({ toolId, version, at, publishedByUid, publishedByName }) {
    const result = await this._writeTransaction(db => {
      db.prepare("UPDATE team_tools SET status = 'superseded', updated_at = ? WHERE tool_id = ? AND version <> ? AND status IN ('published', 'disabled')")
        .run(at, toolId, version)
      const changed = db.prepare("UPDATE team_tools SET status = 'published', published_at = ?, published_by_uid = ?, published_by_name = ?, updated_at = ? WHERE tool_id = ? AND version = ? AND status = 'draft'")
        .run(at, publishedByUid, publishedByName, at, toolId, version)
      return Number(changed.changes ?? 0)
    })
    bumpDataVersion(this.root)
    return result
  }

  async setToolVersionStatus({ toolId, version, status, at }) {
    const result = await this._writeTransaction(db => {
      const changed = db.prepare('UPDATE team_tools SET status = ?, updated_at = ? WHERE tool_id = ? AND version = ?')
        .run(status, at, toolId, version)
      return Number(changed.changes ?? 0)
    })
    bumpDataVersion(this.root)
    return result
  }

  async readToolGrants(toolId = null) {
    return this._withReadDb(db => {
      const rows = toolId
        ? db.prepare('SELECT * FROM team_tool_grants WHERE tool_id = ? ORDER BY employee_uid').all(toolId)
        : db.prepare('SELECT * FROM team_tool_grants ORDER BY tool_id, employee_uid').all()
      return rows.map(toolGrantFromRow)
    }, [])
  }

  async replaceToolGrants(toolId, grants) {
    const result = await this._writeTransaction(db => {
      db.prepare('DELETE FROM team_tool_grants WHERE tool_id = ?').run(toolId)
      for (const grant of grants) {
        writeLedgerRow(db, 'team_tool_grants', { tool_id: toolId, ...grant }, { insertOnly: true })
      }
      return db.prepare('SELECT * FROM team_tool_grants WHERE tool_id = ? ORDER BY employee_uid').all(toolId).map(toolGrantFromRow)
    })
    bumpDataVersion(this.root)
    return result
  }

  async appendToolRun(run) {
    const result = await this._withDb(db => writeLedgerRow(db, 'team_tool_runs', run, { insertOnly: true }))
    bumpDataVersion(this.root)
    return this.readToolRun(Number(result.lastInsertRowid))
  }

  async readToolRun(id) {
    return this._withReadDb(db => toolRunFromRow(db.prepare('SELECT * FROM team_tool_runs WHERE id = ?').get(id)), null)
  }

  async readToolRuns(limit = 50) {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 50
    return this._withReadDb(db => db.prepare('SELECT * FROM team_tool_runs ORDER BY id DESC LIMIT ?').all(safeLimit).map(toolRunFromRow), [])
  }

  async countTabItems() {
    return this._withReadDb(db => ({
      tools: Number(db.prepare("SELECT COUNT(DISTINCT tool_id) AS n FROM team_tools WHERE status IN ('published', 'disabled')").get()?.n ?? 0),
      documents: Number(db.prepare('SELECT COUNT(*) AS n FROM employee_documents').get()?.n ?? 0),
      versions: Number(db.prepare('SELECT COUNT(*) AS n FROM versions').get()?.n ?? 0),
      mail: Number(db.prepare('SELECT COUNT(*) AS n FROM employee_mail').get()?.n ?? 0),
    }), { tools: 0, documents: 0, versions: 0, mail: 0 })
  }

}
