const NO_VALUE_RE = /^(none|n\/a|无|没有)$/i
const MAX_MEMORY_NOTE_CHARS = 6000
const MEMORY_LINE_RE = /^\s*MEMORY:\s*(.*)$/i

function assistantTexts(events) {
  const texts = []
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.type !== 'assistant/message') continue
    const content = event.data?.message?.content ?? event.data?.content
    if (!Array.isArray(content)) continue
    const text = content
      .filter(block => block && block.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    if (text.trim()) texts.push(text)
  }
  return texts
}

export function extractMemoryNoteFromEvents(events) {
  const texts = assistantTexts(events)
  for (let i = texts.length - 1; i >= 0; i--) {
    let found = null
    for (const line of texts[i].split(/\r?\n/)) {
      const match = MEMORY_LINE_RE.exec(line)
      if (match) found = match[1].trim()
    }
    if (found === null) continue
    if (!found || NO_VALUE_RE.test(found)) return null
    return found.slice(0, MAX_MEMORY_NOTE_CHARS)
  }
  return null
}

export async function readSessionEventsForMemory(ctx, sessionId) {
  if (!sessionId || !ctx) return null
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
  const agent = agents && typeof agents.get === 'function'
    ? agents.get(sessionId)
    : (ctx.agents && typeof ctx.agents.get === 'function' ? ctx.agents.get(sessionId) : undefined)
  if (agent && typeof agent.session?.readEvents === 'function') {
    try {
      const events = await agent.session.readEvents()
      if (Array.isArray(events)) return events
    } catch {
      // Fall through to the cold session query.
    }
  }
  const query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : undefined
  if (!query || typeof query.readSession !== 'function') return null
  try {
    const snapshot = await query.readSession(sessionId)
    return Array.isArray(snapshot?.events) ? snapshot.events : null
  } catch {
    return null
  }
}

export async function stageInterruptedWorkerMemory(ctx, store, info = {}) {
  const taskId = info.taskId ?? info.task_id ?? null
  const employeeUid = info.employeeUid ?? info.employee_uid ?? null
  const workerSessionId = info.workerSessionId ?? info.worker_session_id ?? null
  if (!taskId || !employeeUid || !workerSessionId) {
    return { staged: false, reason: 'no-worker-session' }
  }
  const events = await readSessionEventsForMemory(ctx, workerSessionId)
  const memoryNote = extractMemoryNoteFromEvents(events)
  if (!memoryNote) return { staged: false, reason: 'no-memory-line' }
  const result = await store.stageMemoryCandidate({
    employee_uid: employeeUid,
    task_id: taskId,
    role: info.role ?? null,
    step_index: info.stepIndex ?? info.step_index ?? null,
    worker_session_id: workerSessionId,
    reason: info.reason ?? null,
    memory_note: memoryNote,
  })
  return result
}
