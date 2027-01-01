import { TeamStore as BaseTeamStore } from '../src/team-store.mjs'

export * from '../src/team-store.mjs'

const CURRENT_VERSION_STATUSES = ['active', 'verifying', 'release_ready']

function fixturePolicy(config) {
  const policy = JSON.parse(JSON.stringify(config.iteration))
  policy.release = { ...(policy.release ?? {}), gate_steps: [], review_roles: [] }
  return policy
}

function nowIso() {
  return new Date().toISOString()
}

// Test-only fixture: the product now refuses to claim or wake unversioned tickets.
// This subclass keeps older scenario tests focused on task/role behaviour by
// automatically maintaining a neutral current fixture version around their tickets.
export class TeamStore extends BaseTeamStore {
  _fixtureSerial(fn) {
    const run = (this._fixtureQueue ?? Promise.resolve()).then(fn, fn)
    this._fixtureQueue = run.then(() => undefined, () => undefined)
    return run
  }

  async _fixtureCancelCurrentVersion() {
    const listed = await this.versionList({})
    for (const current of listed.versions.filter(version => CURRENT_VERSION_STATUSES.includes(version.status))) {
      await this._lock(async () => {
        const { config, state } = await this._initUnsafe()
        const versions = await this._listVersionsUnsafe()
        const version = versions.find(item => item.id === current.id)
        if (!version || !CURRENT_VERSION_STATUSES.includes(version.status)) return
        const at = nowIso()
        for (const task of state.tasks) {
          if (task.version_gate) continue
          if (task.version_id !== version.id) continue
          task.version_id = null
          task.updatedAt = at
        }
        const gate = state.tasks.find(task => task.version_id === version.id && task.version_gate) ?? null
        if (gate && !['delivered', 'cancelled'].includes(gate.status)) {
          gate.status = 'cancelled'
          gate.active = null
          gate.gate = null
          gate.cancelled_at = at
          gate.cancel_reason = 'test fixture version cancelled'
          gate.resolution = 'cancelled'
          gate.closed_by = 'version'
          gate.updatedAt = at
        }
        version.status = 'cancelled'
        version.cancelled_at = at
        version.updated_at = at
        version.revision += 1
        await this._saveState(config, state)
        await this._writeVersionUnsafe(version)
      })
    }
  }

  async _fixtureCreateVersion(ticketIds, title) {
    return this._lock(async () => {
      const { config, state } = await this._initUnsafe()
      const at = nowIso()
      const version = {
        schemaVersion: 2,
        id: await this._nextVersionIdUnsafe(),
        revision: 1,
        label: null,
        title,
        objective: 'Test fixture version.',
        release_criteria: 'Fixture tickets delivered.',
        origin: 'user',
        status: 'active',
        target_at: null,
        ticket_ids: [...ticketIds],
        policy: fixturePolicy(config),
        release_approval: { state: 'not_required' },
        created_at: at,
        updated_at: at,
        activated_at: at,
        gate_requested_at: null,
        released_at: null,
        cancelled_at: null,
        release: null,
      }
      this._applyVersionTicketLinksUnsafe(state, version, version.ticket_ids, at)
      await this._saveState(config, state)
      await this._writeVersionUnsafe(version)
      return version
    })
  }

  async _fixtureEnsureVersion(taskId) {
    const tasks = await this.ledger.readAllTasks()
    const target = tasks.find(task => task.id === taskId)
    if (!target || target.version_id || target.version_gate) return
    if (['delivered', 'cancelled'].includes(target.status)) return
    await this._fixtureCancelCurrentVersion()
    const fresh = await this.ledger.readAllTasks()
    const queue = fresh
      .filter(task => !task.version_id && !task.version_gate
        && !['delivered', 'cancelled', 'active', 'delivering'].includes(task.status))
      .sort((left, right) => {
        if (left.id === taskId) return -1
        if (right.id === taskId) return 1
        return String(left.id).localeCompare(String(right.id))
      })
    const ticketIds = queue.slice(0, 3).map(task => task.id)
    if (!ticketIds.includes(taskId)) ticketIds.unshift(taskId)
    await this._fixtureCreateVersion(ticketIds.slice(0, 3), `Fixture version for ${taskId}`)
  }

  async taskCreate(args = {}) {
    return this._fixtureSerial(async () => {
      const created = await super.taskCreate(args)
      const listed = await this.versionList({})
      const hasCurrent = listed.versions.some(version => CURRENT_VERSION_STATUSES.includes(version.status))
      if (created?.task_id && !hasCurrent) {
        await this._fixtureEnsureVersion(created.task_id)
        const fresh = await this.ledger.readTask(created.task_id)
        if (fresh) {
          created.revision = fresh.revision
          if (created.task) created.task.version_id = fresh.version_id ?? null
        }
      }
      return created
    })
  }

  async claim(args = {}) {
    return this._fixtureSerial(async () => {
      if (args?.task_id) await this._fixtureEnsureVersion(args.task_id)
      return super.claim(args)
    })
  }

  async employeeClaim(args = {}) {
    return this._fixtureSerial(async () => {
      const tasks = await this.ledger.readAllTasks()
      const pending = tasks.find(task => !task.version_id && !task.version_gate
        && ['pending', 'needs_human'].includes(task.status))
      if (pending) await this._fixtureEnsureVersion(pending.id)
      return super.employeeClaim(args)
    })
  }

  async versionCreate(args = {}) {
    return this._fixtureSerial(async () => {
      await this._fixtureCancelCurrentVersion()
      return super.versionCreate(args)
    })
  }

  async deliver(args = {}) {
    return this._fixtureSerial(async () => {
      await this._fixtureCancelCurrentVersion()
      return super.deliver(args)
    })
  }
}
