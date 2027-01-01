function validSelection(selection) {
  return Boolean(selection)
    && typeof selection.provider === 'string' && selection.provider
    && typeof selection.model === 'string' && selection.model
}

/**
 * Keep an employee's direct-chat seat aligned with the saved employee model.
 * A custom employee model is applied as-is; clearing it (inherit default) selects
 * the current DSH default so a previously pinned custom model is replaced too.
 */
export async function applyEmployeeChatModel(ctx, agent, store, employeeUid) {
  if (!agent?.model || typeof agent.model.select !== 'function') {
    return { applied: false, skipped: true, reason: 'model-selection-unavailable' }
  }
  const info = await store.employeeModel({ employee_uid: employeeUid })
  const model = info.model
  let selection = null
  let source = 'employee'
  if (validSelection(model)) {
    selection = {
      provider: model.provider,
      model: model.model,
      ...(model.reasoning_effort ? { reasoningEffort: model.reasoning_effort } : {}),
    }
  } else {
    const defaults = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : undefined
    const fallback = defaults && typeof defaults.currentSelection === 'function' ? defaults.currentSelection() : null
    if (!validSelection(fallback)) {
      return { applied: false, skipped: true, reason: 'employee-uses-default-model' }
    }
    selection = {
      provider: fallback.provider,
      model: fallback.model,
      ...(fallback.reasoningEffort ? { reasoningEffort: fallback.reasoningEffort } : {}),
    }
    source = 'default'
  }
  const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
  if (llm && typeof llm.resolveCallConfig === 'function') {
    try {
      await llm.resolveCallConfig(selection)
    } catch (error) {
      return { applied: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  try {
    agent.model.select(selection)
    return { applied: true, selection, source }
  } catch (error) {
    return { applied: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Apply the saved employee model to the live direct-chat agent, if one exists. */
export async function syncLiveEmployeeChatModel(ctx, store, employeeUid) {
  if (!employeeUid) return { applied: false, skipped: true, reason: 'no-employee' }
  const value = await store.getEmployeeChat({ employee_uid: employeeUid })
  const sessionId = value?.chat?.session_id ?? value?.chat?.sessionId ?? null
  if (!sessionId) return { applied: false, skipped: true, reason: 'no-direct-chat' }
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
  const agent = (agents && typeof agents.get === 'function' ? agents.get(sessionId) : undefined)
    ?? ctx.agents?.get?.(sessionId)
  if (!agent) return { applied: false, skipped: true, reason: 'chat-not-live', session_id: sessionId }
  return { ...(await applyEmployeeChatModel(ctx, agent, store, employeeUid)), session_id: sessionId }
}
