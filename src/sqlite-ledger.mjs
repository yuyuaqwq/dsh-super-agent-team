import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TeamError } from './team-errors.mjs'

export const LEDGER_SCHEMA_VERSION = 1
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
`

function parseJson(text, code, message) {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new TeamError(code, `${message}: ${error.message}`)
  }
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
      db.exec(SCHEMA)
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
}
