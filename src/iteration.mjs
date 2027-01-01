import { TeamError } from './team-errors.mjs'

export const ITERATION_SCHEMA_VERSION = 1
export const VERSION_SCHEMA_VERSION = 2
export const DEFAULT_ITERATION_PRESET = 'weekly_7d'
export const ITERATION_PRESET_IDS = ['on_ready', 'weekly_7d', 'milestone_gate']
export const VERSION_STATUSES = ['planned', 'active', 'verifying', 'release_ready', 'released', 'cancelled']
export const ITERATION_STATES = ['off', 'active', 'paused']
export const AUTONOMY_MODES = ['queue_only', 'goal_autonomous']

export const ITERATION_PRESETS = Object.freeze({
  on_ready: {
    preset: 'on_ready',
    cadence: { min_interval_days: 0 },
    release: {
      approval: 'auto',
      gate_steps: ['developer', 'tester', 'auditor'],
      review_roles: ['tester', 'auditor'],
    },
    scope: { max_items_per_version: 5 },
    watchdog: { stall_minutes: 120, version_timeout_minutes: 480 },
    defaults: { max_versions_per_grant: 3 },
  },
  weekly_7d: {
    preset: 'weekly_7d',
    cadence: { min_interval_days: 7 },
    release: {
      approval: 'auto',
      gate_steps: ['developer', 'tester', 'auditor'],
      review_roles: ['tester', 'auditor'],
    },
    scope: { max_items_per_version: 3 },
    watchdog: { stall_minutes: 120, version_timeout_minutes: 1440 },
    defaults: { max_versions_per_grant: 3 },
  },
  milestone_gate: {
    preset: 'milestone_gate',
    cadence: { min_interval_days: 0 },
    release: {
      approval: 'human',
      gate_steps: ['developer', 'tester', 'auditor'],
      review_roles: ['tester', 'auditor'],
    },
    scope: { max_items_per_version: 8 },
    watchdog: { stall_minutes: 180, version_timeout_minutes: 2880 },
    defaults: { max_versions_per_grant: 3 },
  },
})

const MAX_GATE_STEPS = 16
const MIN_INTERVAL_DAYS = 0
const MAX_INTERVAL_DAYS = 90
const MAX_ITEMS_PER_VERSION = 20
const MAX_VERSIONS_PER_GRANT = 50
const MAX_WATCH_MINUTES = 43200
const VERSION_ID_RE = /^V\d{4,}$/

function clone(value) {
  return structuredClone(value)
}

function isObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function invalid(field, message) {
  throw new TeamError('CONFIG_INVALID', `iteration ${field} ${message}`)
}

function integerInRange(value, fallback, min, max, field) {
  const chosen = value === undefined || value === null ? fallback : value
  if (!Number.isInteger(chosen) || chosen < min || chosen > max) {
    invalid(field, `must be an integer between ${min} and ${max}`)
  }
  return chosen
}

function roleList(value, fallback, field, { allowEmpty = false, maxItems = MAX_GATE_STEPS } = {}) {
  const source = value === undefined || value === null ? fallback : value
  if (!Array.isArray(source)) invalid(field, 'must be an array of role ids')
  const list = []
  for (const item of source) {
    if (typeof item !== 'string' || !item.trim()) invalid(field, 'must contain only non-empty role ids')
    const id = item.trim()
    if (id.length > 32) invalid(field, 'contains a role id longer than 32 characters')
    if (!list.includes(id)) list.push(id)
  }
  if (list.length > maxItems) invalid(field, `cannot contain more than ${maxItems} role ids`)
  if (!allowEmpty && list.length === 0) invalid(field, 'must contain at least one role id')
  return list
}

export function listIterationPresets() {
  return ITERATION_PRESET_IDS.map(id => clone(ITERATION_PRESETS[id]))
}

export function iterationPreset(id) {
  if (!ITERATION_PRESET_IDS.includes(id)) {
    throw new TeamError('INVALID_ARGS', `unknown iteration preset ${JSON.stringify(id)}; available: ${ITERATION_PRESET_IDS.join(', ')}`)
  }
  return clone(ITERATION_PRESETS[id])
}

/**
 * Normalize a complete or partial iteration policy. This validates shape/ranges
 * only; role existence and independent-review validity are checked per team.
 */
export function normalizeIterationPolicy(raw) {
  if (raw === undefined || raw === null) raw = {}
  if (!isObject(raw)) invalid('policy', 'must be an object')
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
    invalid('policy.schemaVersion', 'is unsupported')
  }
  const requestedPreset = raw.preset ?? DEFAULT_ITERATION_PRESET
  if (requestedPreset !== 'custom' && !ITERATION_PRESET_IDS.includes(requestedPreset)) {
    invalid('preset', `must be one of ${ITERATION_PRESET_IDS.join(', ')} or custom`)
  }
  const base = clone(ITERATION_PRESETS[requestedPreset === 'custom' ? DEFAULT_ITERATION_PRESET : requestedPreset])
  const release = isObject(raw.release) ? raw.release : {}
  const cadence = isObject(raw.cadence) ? raw.cadence : {}
  const scope = isObject(raw.scope) ? raw.scope : {}
  const watchdog = isObject(raw.watchdog) ? raw.watchdog : {}
  const defaults = isObject(raw.defaults) ? raw.defaults : {}
  const approval = release.approval ?? base.release.approval
  if (!['auto', 'human'].includes(approval)) invalid('release.approval', 'must be auto or human')
  return {
    schemaVersion: ITERATION_SCHEMA_VERSION,
    preset: requestedPreset,
    cadence: {
      min_interval_days: integerInRange(
        cadence.min_interval_days ?? raw.min_interval_days,
        base.cadence.min_interval_days,
        MIN_INTERVAL_DAYS,
        MAX_INTERVAL_DAYS,
        'cadence.min_interval_days',
      ),
    },
    release: {
      approval,
      gate_steps: roleList(release.gate_steps, base.release.gate_steps, 'release.gate_steps', { allowEmpty: false }),
      // Independence (auto approval needs a review role) is enforced per team
      // in resolveIterationPolicy/validateIterationPolicyForRoles, after preset
      // role filtering. Keep normalization shape-only so a preset can be
      // resolved and downgraded to human approval instead of failing early.
      review_roles: roleList(release.review_roles, base.release.review_roles, 'release.review_roles', { allowEmpty: true }),
    },
    scope: {
      max_items_per_version: integerInRange(
        scope.max_items_per_version ?? raw.max_items_per_version,
        base.scope.max_items_per_version,
        1,
        MAX_ITEMS_PER_VERSION,
        'scope.max_items_per_version',
      ),
    },
    watchdog: {
      stall_minutes: integerInRange(
        watchdog.stall_minutes ?? raw.stall_minutes,
        base.watchdog.stall_minutes,
        1,
        MAX_WATCH_MINUTES,
        'watchdog.stall_minutes',
      ),
      version_timeout_minutes: integerInRange(
        watchdog.version_timeout_minutes ?? raw.version_timeout_minutes,
        base.watchdog.version_timeout_minutes,
        1,
        MAX_WATCH_MINUTES,
        'watchdog.version_timeout_minutes',
      ),
    },
    defaults: {
      max_versions_per_grant: integerInRange(
        defaults.max_versions_per_grant ?? raw.max_versions_per_grant,
        base.defaults.max_versions_per_grant,
        1,
        MAX_VERSIONS_PER_GRANT,
        'defaults.max_versions_per_grant',
      ),
    },
  }
}

function mergeOverrides(base, overrides = {}) {
  if (!isObject(overrides)) throw new TeamError('INVALID_ARGS', 'overrides must be an object')
  const merged = clone(base)
  for (const key of ['cadence', 'release', 'scope', 'watchdog', 'defaults']) {
    if (overrides[key] === undefined) continue
    if (!isObject(overrides[key])) throw new TeamError('INVALID_ARGS', `overrides.${key} must be an object`)
    merged[key] = { ...(merged[key] ?? {}), ...overrides[key] }
  }
  if (overrides.preset !== undefined) merged.preset = overrides.preset
  // Accept top-level flattened fields too when callers use config-like JSON.
  for (const key of ['min_interval_days', 'max_items_per_version', 'stall_minutes', 'version_timeout_minutes', 'max_versions_per_grant']) {
    if (overrides[key] !== undefined) merged[key] = overrides[key]
  }
  return merged
}

export function independentReviewValid(policy) {
  const gate = policy?.release?.gate_steps ?? []
  const review = policy?.release?.review_roles ?? []
  if (gate.length < 2 || review.length === 0) return false
  if (review.includes(gate[0])) return false
  return gate.slice(1).some(roleId => review.includes(roleId))
}

function assertRolesExist(roleIds, roles, field, { allowEmpty = false } = {}) {
  if (!Array.isArray(roleIds)) invalid(field, 'must be an array')
  if (!allowEmpty && roleIds.length === 0) invalid(field, 'must contain at least one role id')
  for (const roleId of roleIds) {
    const role = roles?.[roleId]
    if (!role) throw new TeamError('INVALID_ARGS', `${field} references unknown role ${JSON.stringify(roleId)}`)
    if (!role.assignable) throw new TeamError('INVALID_ARGS', `${field} references role ${roleId}, which is not assignable`)
  }
}

/**
 * Resolve a project's effective policy from an optional preset + overrides.
 * Preset role lists are filtered to the current team. When auto release no
 * longer has an independent reviewer after filtering, the preset falls back to
 * human approval with a warning; explicitly requested auto release is rejected.
 */
export function resolveIterationPolicy({ currentPolicy, roles, preset, overrides = {}, fallbackSteps = [] } = {}) {
  if (!isObject(roles)) throw new TeamError('INVALID_ARGS', 'roles are required')
  const overrideRelease = isObject(overrides) && isObject(overrides.release) ? overrides.release : {}
  const explicitGate = overrideRelease.gate_steps !== undefined
  const explicitReview = overrideRelease.review_roles !== undefined
  const explicitApproval = overrideRelease.approval !== undefined
  let base
  const fromPreset = preset !== undefined
  if (fromPreset) {
    if (!ITERATION_PRESET_IDS.includes(preset)) {
      throw new TeamError('INVALID_ARGS', `unknown iteration preset ${JSON.stringify(preset)}; available: ${ITERATION_PRESET_IDS.join(', ')}`)
    }
    base = clone(ITERATION_PRESETS[preset])
    base.release.gate_steps = base.release.gate_steps.filter(id => roles[id]?.assignable)
    base.release.review_roles = base.release.review_roles.filter(id => roles[id]?.assignable)
    if (base.release.gate_steps.length === 0) {
      const fallback = (Array.isArray(fallbackSteps) ? fallbackSteps : []).filter(id => roles[id]?.assignable)
      base.release.gate_steps = fallback.length > 0
        ? [...new Set(fallback)].slice(0, MAX_GATE_STEPS)
        : Object.keys(roles).filter(id => roles[id]?.assignable).slice(0, 1)
    }
  } else {
    base = clone(currentPolicy ? normalizeIterationPolicy(currentPolicy) : ITERATION_PRESETS[DEFAULT_ITERATION_PRESET])
  }
  let merged = mergeOverrides(base, overrides)
  let policy = normalizeIterationPolicy(merged)
  if (explicitGate) assertRolesExist(policy.release.gate_steps, roles, 'release.gate_steps')
  if (explicitReview) assertRolesExist(policy.release.review_roles, roles, 'release.review_roles', { allowEmpty: policy.release.approval === 'human' })
  if (fromPreset && !explicitGate) assertRolesExist(policy.release.gate_steps, roles, 'release.gate_steps')
  if (fromPreset && !explicitReview) assertRolesExist(policy.release.review_roles, roles, 'release.review_roles', { allowEmpty: true })
  const warnings = []
  if (policy.release.approval === 'auto' && !independentReviewValid(policy)) {
    if (fromPreset && !explicitGate && !explicitReview && !explicitApproval) {
      policy = { ...policy, release: { ...policy.release, approval: 'human' } }
      warnings.push('当前团队没有满足独立评审条件的 gate_steps/review_roles，预设已降级为人工发版审批')
    } else {
      throw new TeamError('INDEPENDENT_REVIEW_REQUIRED', 'release.approval="auto" requires at least two distinct gate_steps: a fixer first and an independent review role later; set release.approval="human" or configure review_roles/gate_steps')
    }
  }
  assertRolesExist(policy.release.gate_steps, roles, 'release.gate_steps')
  assertRolesExist(policy.release.review_roles, roles, 'release.review_roles', { allowEmpty: true })
  return { policy, warnings }
}

export function validateIterationPolicyForRoles(policy, roles) {
  assertRolesExist(policy.release.gate_steps, roles, 'release.gate_steps')
  assertRolesExist(policy.release.review_roles, roles, 'release.review_roles', { allowEmpty: true })
  if (policy.release.approval === 'auto' && !independentReviewValid(policy)) {
    throw new TeamError('INDEPENDENT_REVIEW_REQUIRED', 'release.approval="auto" requires an independent review role after the fixer in gate_steps')
  }
}

export function initialIterationState(policy) {
  return {
    schemaVersion: ITERATION_SCHEMA_VERSION,
    state: 'off',
    mode: 'queue_only',
    granted_at: null,
    granted_by_session_id: null,
    max_versions: policy?.defaults?.max_versions_per_grant ?? 3,
    paused_at: null,
    pause_reason: null,
    notify_pending: null,
    watchdog: null,
  }
}

export function normalizeIterationState(raw, policy) {
  if (raw === null || raw === undefined) return initialIterationState(policy)
  if (!isObject(raw) || raw.schemaVersion !== ITERATION_SCHEMA_VERSION) {
    throw new TeamError('ITERATION_STATE_INVALID', '.super-team/iteration/state.json is malformed or has an unsupported schemaVersion')
  }
  const defaults = initialIterationState(policy)
  const state = raw.state ?? defaults.state
  if (!ITERATION_STATES.includes(state)) throw new TeamError('ITERATION_STATE_INVALID', 'iteration state must be off, active, or paused')
  const mode = raw.mode ?? defaults.mode
  if (!AUTONOMY_MODES.includes(mode)) throw new TeamError('ITERATION_STATE_INVALID', 'iteration mode must be queue_only or goal_autonomous')
  let maxVersions = raw.max_versions ?? defaults.max_versions
  if (!Number.isInteger(maxVersions) || maxVersions < 1 || maxVersions > MAX_VERSIONS_PER_GRANT) {
    throw new TeamError('ITERATION_STATE_INVALID', 'iteration max_versions must be an integer between 1 and 50')
  }
  const normalizeTime = (value) => value === null || value === undefined ? null : String(value)
  const notify = raw.notify_pending === null || raw.notify_pending === undefined ? null : raw.notify_pending
  if (notify !== null && !isObject(notify)) throw new TeamError('ITERATION_STATE_INVALID', 'iteration notify_pending must be an object or null')
  let watchdog = null
  if (raw.watchdog !== null && raw.watchdog !== undefined) {
    if (!isObject(raw.watchdog) || typeof raw.watchdog.version_id !== 'string') {
      throw new TeamError('ITERATION_STATE_INVALID', 'iteration watchdog is malformed')
    }
    watchdog = {
      version_id: raw.watchdog.version_id,
      window_started_at: normalizeTime(raw.watchdog.window_started_at),
      last_progress_at: normalizeTime(raw.watchdog.last_progress_at),
      waiting_since: normalizeTime(raw.watchdog.waiting_since),
    }
  }
  return {
    ...defaults,
    ...raw,
    schemaVersion: ITERATION_SCHEMA_VERSION,
    state,
    mode,
    granted_at: normalizeTime(raw.granted_at),
    granted_by_session_id: typeof raw.granted_by_session_id === 'string' ? raw.granted_by_session_id : null,
    max_versions: maxVersions,
    paused_at: normalizeTime(raw.paused_at),
    pause_reason: raw.pause_reason === undefined ? null : raw.pause_reason,
    notify_pending: notify,
    watchdog,
  }
}

export function newWatchdog(versionId, now = nowIso()) {
  return {
    version_id: versionId,
    window_started_at: now,
    last_progress_at: now,
    waiting_since: null,
  }
}

export function nowIso() {
  return new Date().toISOString()
}

export function versionIdNumber(id) {
  return Number(String(id).replace(/^V/, ''))
}

export function sortVersions(versions = []) {
  return [...versions].sort((a, b) => versionIdNumber(a.id) - versionIdNumber(b.id))
}

export function isVersionId(value) {
  return typeof value === 'string' && VERSION_ID_RE.test(value)
}

export function normalizeVersion(raw) {
  if (!isObject(raw) || raw.schemaVersion !== VERSION_SCHEMA_VERSION || !isVersionId(raw.id)
    || !Number.isInteger(raw.revision) || raw.revision < 1) {
    throw new TeamError('VERSION_INVALID', 'version.json is malformed or has an unsupported schemaVersion')
  }
  if (!Array.isArray(raw.ticket_ids) || raw.ticket_ids.some(id => typeof id !== 'string' || !/^T\d+$/.test(id))
    || new Set(raw.ticket_ids).size !== raw.ticket_ids.length || !VERSION_STATUSES.includes(raw.status)) {
    throw new TeamError('VERSION_INVALID', `version ${raw.id} is malformed`)
  }
  return clone(raw)
}

export function deriveVersionProgress(version, tasks) {
  const ticketIds = Array.isArray(version.ticket_ids) ? version.ticket_ids : []
  const ticketStates = ticketIds.map(ticketId => {
    const task = tasks.find(candidate => candidate.id === ticketId && !candidate.version_gate) ?? null
    return {
      ticket_id: ticketId,
      status: task ? task.status : 'missing',
      title: task?.title ?? null,
      type: task?.type ?? null,
      priority: task?.priority ?? null,
      assignee_role: task?.assignee_role ?? task?.steps?.[task?.currentIndex ?? 0] ?? null,
      assignee_roles: task
        ? [...new Set([
            task.assignee_role ?? task.steps?.[task.currentIndex ?? 0] ?? task.steps?.[0] ?? null,
            ...(Array.isArray(task.co_assignee_roles) ? task.co_assignee_roles : []),
          ].filter(Boolean))]
        : [],
      co_assignee_roles: Array.isArray(task?.co_assignee_roles) ? [...task.co_assignee_roles] : [],
      current_index: Number.isInteger(task?.currentIndex) ? task.currentIndex : 0,
      reporter_role: task?.reporter_role ?? null,
      steps: Array.isArray(task?.steps) ? [...task.steps] : [],
    }
  })
  const gate = tasks.find(task => task.version_id === version.id && task.version_gate === true) ?? null
  return {
    tickets_total: ticketIds.length,
    tickets_delivered: ticketStates.filter(ticket => ticket.status === 'delivered').length,
    tickets_cancelled: ticketStates.filter(ticket => ticket.status === 'cancelled').length,
    tickets_missing: ticketStates.filter(ticket => ticket.status === 'missing').length,
    ticket_states: ticketStates,
    all_tickets_delivered: ticketIds.length > 0 && ticketStates.every(ticket => ticket.status === 'delivered'),
    gate_task_id: gate?.id ?? null,
    gate_status: gate?.status ?? null,
    gate_delivered: gate?.status === 'delivered',
    linked_tasks: tasks.filter(t => t.version_id === version.id),
  }
}

export function countVersionsStartedInGrant(versions, iteration) {
  if (!iteration?.granted_at) return 0
  const startedAt = Date.parse(iteration.granted_at)
  if (!Number.isFinite(startedAt)) return 0
  const cleaned = Array.isArray(iteration.cleaned_versions) ? iteration.cleaned_versions : []
  const seen = new Set()
  let count = 0
  for (const version of [...versions, ...cleaned]) {
    if (!version || typeof version !== 'object') continue
    const id = typeof version.id === 'string' ? version.id : null
    if (id && seen.has(id)) continue
    if (id) seen.add(id)
    const at = version.activated_at ? Date.parse(version.activated_at) : NaN
    if (Number.isFinite(at) && at >= startedAt) count += 1
  }
  return count
}

export function priorReleasedAt(version, versions) {
  const times = versions
    .filter(other => other.id !== version.id && other.status === 'released' && other.released_at)
    .map(other => Date.parse(other.released_at))
    .filter(value => Number.isFinite(value))
  return times.length > 0 ? new Date(Math.max(...times)).toISOString() : null
}

export function earliestReleaseAt(version, versions) {
  const days = version?.policy?.min_interval_days ?? 0
  const prior = priorReleasedAt(version, versions)
  if (!prior) return null
  return new Date(Date.parse(prior) + days * 86400000).toISOString()
}

export function currentVersionOf(versions) {
  return versions.find(version => ['active', 'verifying', 'release_ready'].includes(version.status)) ?? null
}

export function computeNextAction({ iteration, versions, tasks, now = Date.now() }) {
  const state = iteration?.state ?? 'off'
  if (state === 'off') return { action: 'off' }
  if (state === 'paused') return { action: 'paused', reason: iteration.pause_reason ?? null, notify: iteration.notify_pending ?? null }
  const current = currentVersionOf(versions)
  const planned = sortVersions(versions.filter(version => version.status === 'planned'))
  const started = countVersionsStartedInGrant(versions, iteration)
  const budgetOk = started < (iteration.max_versions ?? 0)
  if (current) {
    const linked = tasks.filter(task => task.version_id === current.id)
    if (current.status === 'release_ready') {
      const policy = current.policy ?? {}
      if (policy.release_approval === 'human') {
        const approval = current.release_approval?.state ?? 'not_requested'
        if (approval === 'not_requested') return { action: 'request_approval', version_id: current.id, revision: current.revision }
        if (approval !== 'approved') return { action: 'wait_approval', version_id: current.id, revision: current.revision }
      }
      const earliest = earliestReleaseAt(current, versions)
      if (earliest && Date.parse(earliest) > now) {
        return { action: 'wait_window', version_id: current.id, revision: current.revision, open_at: earliest }
      }
      return { action: 'release', version_id: current.id, revision: current.revision }
    }
    if (linked.some(task => ['pending', 'active', 'delivering', 'ready_delivery'].includes(task.status))) {
      return { action: 'drive_tasks', version_id: current.id, revision: current.revision }
    }
    if (linked.some(task => task.status === 'needs_human')) {
      return { action: 'waiting_human', version_id: current.id, revision: current.revision }
    }
    return { action: 'attention', version_id: current.id, revision: current.revision, reason: 'active version has no runnable or human-blocked task' }
  }
  if (budgetOk && planned.length > 0) {
    const next = planned[0]
    return { action: 'activate_next', version_id: next.id, revision: next.revision }
  }
  if (budgetOk && iteration.mode === 'goal_autonomous') return { action: 'propose_next' }
  if (budgetOk) return { action: 'waiting_for_plan' }
  return { action: 'budget_exhausted' }
}

export function buildIterationSummary({ policy, iteration, versions, tasks, now = Date.now() }) {
  const sorted = sortVersions(versions)
  const current = currentVersionOf(sorted)
  const planned = sorted.filter(version => version.status === 'planned')
  const next = computeNextAction({ iteration, versions: sorted, tasks, now })
  const started = countVersionsStartedInGrant(sorted, iteration)
  const remaining = Math.max(0, (iteration.max_versions ?? 0) - started)
  const lastReleased = sorted
    .filter(version => version.status === 'released' && version.released_at)
    .sort((a, b) => String(b.released_at).localeCompare(String(a.released_at)))[0] ?? null
  let active = null
  if (current) {
    const progress = deriveVersionProgress(current, tasks)
    active = {
      id: current.id,
      label: current.label ?? null,
      title: current.title,
      status: current.status,
      revision: current.revision,
      ticket_ids: [...current.ticket_ids],
      tickets_total: progress.tickets_total,
      tickets_delivered: progress.tickets_delivered,
      tickets_cancelled: progress.tickets_cancelled,
      tickets_missing: progress.tickets_missing,
      gate_task_id: progress.gate_task_id,
      gate_status: progress.gate_status,
      release_approval: current.release_approval ? { ...current.release_approval } : { state: 'not_required' },
      release_window_open_at: (() => {
        const earliest = earliestReleaseAt(current, sorted)
        return earliest && Date.parse(earliest) > now ? earliest : null
      })(),
      next_action: next.action,
    }
  }
  return {
    state: iteration.state,
    mode: iteration.mode,
    preset: policy?.preset ?? null,
    policy: policy ? {
      min_interval_days: policy.cadence.min_interval_days,
      release_approval: policy.release.approval,
      gate_steps: [...policy.release.gate_steps],
      review_roles: [...policy.release.review_roles],
      max_items_per_version: policy.scope.max_items_per_version,
    } : null,
    grant: {
      max_versions: iteration.max_versions,
      versions_started: started,
      remaining,
    },
    active,
    queue: planned.map(version => ({
      id: version.id,
      label: version.label ?? null,
      title: version.title,
      status: version.status,
      revision: version.revision,
      origin: version.origin,
      ticket_count: version.ticket_ids.length,
    })),
    backlog: (() => {
      const tickets = tasks.filter(task => !task.version_id && !task.version_gate
        && !['delivered', 'cancelled'].includes(task.status))
      return {
        tickets_total: tickets.length,
        ticket_ids: tickets.slice(0, 50).map(task => task.id),
        has_more: tickets.length > 50,
      }
    })(),
    last_release: lastReleased ? {
      id: lastReleased.id,
      label: lastReleased.label ?? null,
      title: lastReleased.title,
      released_at: lastReleased.released_at,
    } : null,
    next_release_earliest: current ? earliestReleaseAt(current, sorted) : null,
    pause_reason: iteration.pause_reason ?? null,
    notify: iteration.notify_pending ? { ...iteration.notify_pending } : null,
    next_action: next.action,
    next_action_version_id: next.version_id ?? null,
    next_action_revision: next.revision ?? null,
    next_action_open_at: next.open_at ?? null,
    next_action_reason: next.reason ?? null,
  }
}

export function summarizeVersion(version, { versions, tasks, iteration, now = Date.now() }) {
  const progress = deriveVersionProgress(version, tasks)
  const sorted = sortVersions(versions)
  const current = currentVersionOf(sorted)
  const next = current && current.id === version.id
    ? computeNextAction({ iteration, versions: sorted, tasks, now })
    : null
  return {
    ...clone(version),
    progress: {
      tickets_total: progress.tickets_total,
      tickets_delivered: progress.tickets_delivered,
      tickets_cancelled: progress.tickets_cancelled,
      tickets_missing: progress.tickets_missing,
      ticket_states: progress.ticket_states,
      all_tickets_delivered: progress.all_tickets_delivered,
      gate_task_id: progress.gate_task_id,
      gate_status: progress.gate_status,
      gate_delivered: progress.gate_delivered,
    },
    tickets: progress.ticket_states,
    link: {
      ticket_ids: [...version.ticket_ids],
      gate_task_id: progress.gate_task_id,
    },
    ...(next ? { next_action: next.action } : {}),
  }
}
