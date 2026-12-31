/**
 * Long-term PM wake-up management. All operations act on the current primary
 * PM session and reuse one DSH schedule task titled `Superteam tick · <project>`.
 */

export function tickTitle(projectName) {
  return `Superteam tick · ${String(projectName)}`.slice(0, 120)
}

export function tickPrompt(projectName, pmSessionId) {
  return [
    `[Superteam tick] Scheduled background check-in for project "${projectName}" (primary PM session ${pmSessionId}).`,
    'Call superteam_status first. This is a background check-in, NOT a new user assignment.',
    '- If office.is_primary_pm is false: stop quietly. Do not create, change, or message anything.',
    '- If there are ready work or ready delivery items, continue the team loop as instructed and surface only what the PM SOP allows.',
    '- If a task is active, wait quietly unless you were just woken by a worker completion notice or the active claim is stale. Do not dispatch the same step twice.',
    '- If a task is in needs_human, do not repeat the question or decide for the user. End quietly unless the current turn also contains a new user answer.',
    '- Autonomous iteration branch (only when iteration.state is "active"): after finishing the normal ready/active task loop, follow iteration.next_action from superteam_status.',
    '  * activate_next: call superteam_version(action="activate") for the next planned version with its revision; the version references existing tickets and activation does not create or copy tasks.',
    '  * request_approval: call superteam_version(action="release") once with the active version revision to enter pending approval; ask the user once and stop. Never call approve_release; only the user can approve.',
    '  * release: only when next_action is release, call superteam_version(action="release") with the active revision and a concise release report, then send that one version release report to the user.',
    '  * propose_next: only in goal_autonomous mode with an empty active/planned queue; create one real ticket with superteam_task_create first, then create one version with origin="pm" referencing its ticket_ids, and activate it within the existing grant.',
    '  * wait_approval, wait_window, waiting_human, drive_tasks, or waiting_for_plan: do not invent version-layer work. drive_tasks is handled by the normal loop; waiting states stay quiet unless the user just answered.',
    '  * A watchdog notice is the one exception while paused: if iteration.state is "paused" and iteration.notify is present, send one concise explanation to the user, call superteam_autonomy(action="acknowledge"), and then end quietly.',
    '- In a tick never call superteam_tick or any schedule_* tool; never call superteam_autonomy enable/configure/resume/disable/pause; never call approve_release. Never call superteam_task_create except in the propose_next branch above; Host handles pausing and authorization.',
    '- If iteration.state is "off", or "paused" without a watchdog notice, and there is no ready/active work, end the turn silently: call no more tools and emit NO user-facing text (do not output "NO_WORK" or a progress sentence). Do NOT create new tasks/versions except the propose_next branch, and do NOT modify schedules from a tick. Never call superteam_tick from a tick message.',
    '- Never call superteam_tick from a tick message. Never create or modify any scheduled task.',
    '- Keep internal activity silent; only a real decision, real blocker, or final delivery may reach the user.',
  ].join('\n')
}

function isScheduleEntry(value) {
  return Boolean(value && typeof value === 'object' && typeof value.id === 'string' && typeof value.kind === 'string' && typeof value.title === 'string')
}

function summarize(entry) {
  return {
    id: entry.id,
    title: entry.title,
    status: entry.status ?? null,
    kind: entry.kind,
    every_seconds: entry.everySeconds ?? null,
    target: entry.target ?? null,
    next_occurrence: entry.scheduledAt ?? null,
    updated_at: entry.updatedAt ?? null,
    last_delivery: entry.lastDelivery ?? null,
  }
}

export async function manageTick({ schedule, store, args = {}, sessionId, actorSessionId, signal }) {
  if (!schedule || typeof schedule.create !== 'function' || typeof schedule.list !== 'function') {
    throw new Error('SCHEDULE_UNAVAILABLE: DSH schedule service is not available')
  }
  if (typeof sessionId !== 'string' || !sessionId.trim()) throw new Error('INVALID_ARGS: sessionId is required')
  const action = args.action
  if (!['ensure', 'status', 'pause', 'disable'].includes(action)) {
    throw new Error('INVALID_ARGS: action must be ensure, status, pause, or disable')
  }
  const status = await store.status({ sessionId })
  if (!status.office?.is_primary_pm) {
    throw new Error(status.office?.warning ?? 'NOT_PRIMARY_PM: this is not the primary PM session')
  }
  if (['pause', 'disable'].includes(action) && status.iteration?.state === 'active') {
    throw new Error('AUTONOMY_TICK_REQUIRED: pause or disable autonomy first with superteam_autonomy; the PM wake schedule cannot be paused/removed while autonomy is active')
  }
  const projectName = status.project.name
  const title = tickTitle(projectName)
  const prompt = tickPrompt(projectName, sessionId)
  const officeTick = status.office.tick ?? null
  const actor = actorSessionId ?? sessionId

  const findStored = async () => {
    if (!officeTick?.scheduleId) return null
    const result = await schedule.view({ id: officeTick.scheduleId })
    return isScheduleEntry(result) ? result : null
  }
  const findMine = async () => {
    const page = await schedule.list({ active: true, limit: 500 })
    return page.items.find(item =>
      item.target?.kind === 'session'
      && item.target.sessionId === sessionId
      && typeof item.title === 'string'
      && item.title.startsWith('Superteam tick · ')) ?? null
  }
  const findExisting = async () => (await findStored()) ?? (await findMine())

  if (action === 'status') {
    const existing = await findExisting()
    return {
      action,
      is_primary_pm: true,
      project: projectName,
      pm_session_id: sessionId,
      schedule: existing ? summarize(existing) : null,
      office_tick: officeTick,
      default_every_minutes: officeTick?.everySeconds ? Math.round(officeTick.everySeconds / 60) : 60,
      hint: existing
        ? 'A recurring tick exists. Use action="ensure" with every_minutes to change frequency, "pause" to pause, or "disable" to remove it.'
        : 'No recurring tick exists for this primary PM session yet. The user must explicitly ask for long-term follow-up before calling action="ensure".',
    }
  }

  if (action === 'ensure') {
    const minutes = args.every_minutes ?? (officeTick?.everySeconds ? Math.round(officeTick.everySeconds / 60) : 60)
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
      throw new Error('INVALID_ARGS: every_minutes must be an integer from 1 through 10080')
    }
    const seconds = minutes * 60
    const existing = await findExisting()
    let entry = null
    if (existing) {
      const edited = await schedule.edit({
        id: existing.id,
        action: 'update',
        patch: {
          title,
          prompt,
          timing: { kind: 'every', every_seconds: seconds },
          target: { kind: 'session', sessionId },
          active: true,
        },
      }, actor, signal)
      if (isScheduleEntry(edited)) {
        entry = edited
      } else if (edited?.code === 'schedule_not_found') {
        entry = null
      } else if (edited?.code === 'schedule_conflict') {
        return {
          action,
          conflict: true,
          schedule_id: existing.id,
          message: 'The schedule changed while updating. Call superteam_tick(action="status") and retry with the current state; no duplicate was created.',
        }
      } else {
        throw new Error(`SCHEDULE_EDIT_FAILED: ${JSON.stringify(edited)}`)
      }
    }
    if (!entry) {
      const created = await schedule.create({
        title,
        prompt,
        timing: { kind: 'every', every_seconds: seconds },
        target: { kind: 'session', sessionId },
      }, actor, signal)
      if (!isScheduleEntry(created)) throw new Error(`SCHEDULE_CREATE_FAILED: ${JSON.stringify(created)}`)
      entry = created
    }
    const recorded = await store.recordTick({
      sessionId,
      scheduleId: entry.id,
      everySeconds: seconds,
      title,
      targetSessionId: sessionId,
    })
    return {
      action,
      schedule_id: entry.id,
      title,
      every_minutes: minutes,
      every_seconds: seconds,
      target_session_id: sessionId,
      status: entry.status ?? null,
      next_occurrence: entry.scheduledAt ?? null,
      recorded: Boolean(recorded),
      note: `One recurring background check-in is now attached to this primary PM session. Do not create another; use ensure to change the frequency. The schedule only fires while DSH is running.`,
    }
  }

  // pause / disable
  const existing = await findExisting()
  if (!existing) {
    if (action === 'disable') await store.recordTick({ sessionId, scheduleId: null })
    return {
      action,
      schedule: null,
      note: action === 'pause' ? 'No tick schedule was found for this session.' : 'No tick schedule needed removal for this session.',
    }
  }
  if (action === 'disable') {
    const result = await schedule.edit({ id: existing.id, action: 'delete' }, actor, signal)
    if (!(result?.deleted === true || result?.code === 'schedule_not_found')) {
      throw new Error(`SCHEDULE_DELETE_FAILED: ${JSON.stringify(result)}`)
    }
    await store.recordTick({ sessionId, scheduleId: null })
    return {
      action,
      schedule_id: existing.id,
      removed: true,
      note: 'The recurring background check-in for this project was removed.',
    }
  }
  const paused = await schedule.edit({ id: existing.id, action: 'update', patch: { active: false } }, actor, signal)
  if (!isScheduleEntry(paused)) throw new Error(`SCHEDULE_PAUSE_FAILED: ${JSON.stringify(paused)}`)
  return {
    action,
    schedule_id: paused.id,
    status: paused.status ?? 'paused',
    note: 'The recurring background check-in is paused. Its history is kept; use ensure to resume or change it.',
  }
}
