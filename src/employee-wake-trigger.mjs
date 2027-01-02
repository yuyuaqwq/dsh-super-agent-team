let trigger = null

export function registerEmployeeWakeTrigger(listener) {
  if (typeof listener !== 'function') throw new TypeError('employee wake trigger listener must be a function')
  trigger = listener
  return () => {
    if (trigger === listener) trigger = null
  }
}

export function triggerEmployeeWake(options = {}) {
  if (typeof trigger !== 'function') return false
  try {
    const result = trigger(options)
    if (result && typeof result.catch === 'function') result.catch(() => {})
  } catch {
    // Wake triggers are opportunistic: the polling scan and panel status remain the fallback.
  }
  return true
}
