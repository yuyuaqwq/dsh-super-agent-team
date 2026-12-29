import { TeamStore, TeamError } from './src/team-store.mjs'
import { manageTick } from './src/tick.mjs'

export const name = 'superteam-host'
export const inject = ['connection', 'webServer', 'agents', 'workingDirectory']

function success(value) {
  return { ok: true, value }
}

function failure(code, message, details = {}) {
  return { ok: false, error: { code, message, details } }
}

function failureFrom(error) {
  if (error instanceof TeamError) {
    return failure(`superteam/${error.code.toLowerCase().replace(/_/g, '-')}`, error.message)
  }
  return failure('superteam/internal', error instanceof Error ? error.message : String(error))
}

function payloadObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function applyTitle(ctx, agent, title) {
  const titleService = ctx.get('sessionTitle')
  if (!titleService || typeof titleService.rename !== 'function') {
    return { applied: false, error: 'session title service is unavailable' }
  }
  try {
    titleService.rename(agent.session, title)
    return { applied: true }
  } catch (error) {
    return { applied: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function liveTick(ctx, snapshot) {
  if (!snapshot.initialized || !snapshot.office?.tick?.scheduleId) {
    return { tick_live: null }
  }
  const schedule = ctx.get('schedule')
  if (!schedule || typeof schedule.view !== 'function') {
    return { tick_live: null, tick_error: 'DSH schedule service is unavailable' }
  }
  try {
    const task = await schedule.view({ id: snapshot.office.tick.scheduleId })
    if (task && typeof task.kind === 'string' && typeof task.id === 'string') {
      return {
        tick_live: {
          id: task.id,
          title: task.title,
          status: task.status ?? 'active',
          every_seconds: task.everySeconds ?? null,
          next_occurrence: task.scheduledAt ?? null,
          target: task.target ?? null,
          updated_at: task.updatedAt ?? null,
        },
      }
    }
    return { tick_live: null }
  } catch (error) {
    return { tick_live: null, tick_error: error instanceof Error ? error.message : String(error) }
  }
}

async function panelValue(ctx, store, sessionId, preset) {
  const base = await store.panelSnapshot({ sessionId })
  const live = await liveTick(ctx, base)
  const panel = { ...base, ...live, session_preset: preset }
  const pmId = panel.initialized ? panel.office.pm_session_id : null
  const isPrimary = panel.initialized ? panel.office.is_primary_pm : false
  const isSuperteam = preset === 'superteam'
  const hasPrimary = Boolean(pmId)
  return {
    ...panel,
    can_write: isSuperteam && (!panel.initialized || !hasPrimary || isPrimary),
    can_bind: isSuperteam && (!panel.initialized || !hasPrimary),
    can_adopt: isSuperteam && panel.initialized && hasPrimary && !isPrimary,
    schedule_available: Boolean(ctx.get('schedule')),
  }
}

async function resolveContext(ctx, sessionId, signal) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new TeamError('INVALID_ARGS', 'sessionId is required')
  }
  const normalizedSessionId = sessionId.trim()
  const agent = ctx.agents.get(normalizedSessionId)
  if (!agent) {
    throw new TeamError('SESSION_NOT_LIVE', 'this session is not live; open the session before using the Superteam panel')
  }
  const root = await ctx.workingDirectory.ensure(agent, signal)
  const store = new TeamStore(root)
  const preset = ctx.get('agentPresets')?.presetForSession(agent.session) ?? null
  return { agent, store, sessionId: normalizedSessionId, preset }
}

async function requireWritable(ctx, store, sessionId, preset) {
  if (preset !== 'superteam') {
    throw new TeamError('WRONG_PRESET', 'the Superteam panel can only change this project from a session using the 「超级团队」 (superteam) preset')
  }
  const snapshot = await store.panelSnapshot({ sessionId })
  if (snapshot.initialized && snapshot.office.pm_session_id && snapshot.office.pm_session_id !== sessionId) {
    throw new TeamError(
      'NOT_PRIMARY_PM',
      `this project already has a long-term PM session: ${snapshot.office.pm_session_id} (${snapshot.office.title}). Open that session, or use "接管为项目指挥台" in the panel after confirming the move.`,
    )
  }
  return snapshot
}

export function apply(ctx) {
  ctx.effect(() => ctx.connection.rpc.handle('/superteam', async (endpoint, rawPayload, signal) => {
    const payload = payloadObject(rawPayload)
    try {
      if (endpoint === 'getPanel') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        return success(await panelValue(ctx, store, sessionId, preset))
      }

      if (endpoint === 'getRoleDetail') {
        const { store } = await resolveContext(ctx, payload.sessionId, signal)
        const args = {}
        for (const field of ['role', 'records_offset', 'records_limit', 'memory_offset', 'memory_limit']) {
          if (payload[field] !== undefined) args[field] = payload[field]
        }
        return success(await store.roleDetail(args))
      }

      if (endpoint === 'deleteRole') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const deleted = await store.configureRole({ sessionId, action: 'delete', role: payload.role })
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, deleted })
      }

      if (endpoint === 'bind') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        if (preset !== 'superteam') {
          return failure('superteam/wrong-preset', '请在新建会话时选择「超级团队」预设，再把这个会话设为项目 PM 指挥台。')
        }
        const snapshot = await store.panelSnapshot({ sessionId })
        if (snapshot.initialized && snapshot.office.pm_session_id && snapshot.office.pm_session_id !== sessionId) {
          return failure('superteam/not-primary', `本项目已有长期 PM 会话 ${snapshot.office.pm_session_id}（${snapshot.office.title}）。请回到原会话，或在面板里确认“接管为项目指挥台”。`)
        }
        const status = await store.status({ sessionId })
        const title = applyTitle(ctx, agent, status.office.title)
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, title })
      }

      if (endpoint === 'saveRole') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const args = { sessionId, action: 'set' }
        for (const field of ['role', 'name', 'charter', 'assignable', 'model', 'clear_model']) {
          if (payload[field] !== undefined) args[field] = payload[field]
        }
        const saved = await store.configureRole(args)
        const snapshot = await store.panelSnapshot({ sessionId })
        const title = snapshot.initialized && snapshot.office.is_primary_pm ? applyTitle(ctx, agent, snapshot.office.title) : { applied: false }
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, saved, title })
      }

      if (endpoint === 'setTick') {
        const { store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        await requireWritable(ctx, store, sessionId, preset)
        const schedule = ctx.get('schedule')
        if (!schedule) {
          return failure('superteam/schedule-unavailable', 'DSH schedule service is unavailable; the long-term watch cannot be changed from this deployment.')
        }
        const result = await manageTick({
          schedule,
          store,
          args: {
            action: payload.action,
            ...(payload.every_minutes === undefined ? {} : { every_minutes: payload.every_minutes }),
          },
          sessionId,
          actorSessionId: sessionId,
          signal,
        })
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, tick_result: result })
      }

      if (endpoint === 'adopt') {
        const { agent, store, sessionId, preset } = await resolveContext(ctx, payload.sessionId, signal)
        if (preset !== 'superteam') {
          return failure('superteam/wrong-preset', '只有使用「超级团队」预设的新会话才能接管为项目 PM 指挥台。')
        }
        if (payload.confirm !== true) {
          return failure('superteam/confirmation-required', '接管项目指挥台需要你明确确认。')
        }
        const adopted = await store.adoptSession({ sessionId, confirm: true })
        const title = applyTitle(ctx, agent, adopted.title)
        const panel = await panelValue(ctx, store, sessionId, preset)
        return success({ panel, adopted, title })
      }

      return failure('superteam/unknown-endpoint', `unknown Superteam panel endpoint: ${String(endpoint)}`)
    } catch (error) {
      return failureFrom(error)
    }
  }))
}
