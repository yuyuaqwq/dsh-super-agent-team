import { TeamError } from './team-errors.mjs'
import { TOOL_ID_RE, normalizeToolInputSchema, validateToolInput } from './tool-library.mjs'

export const PIPELINE_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/
export const MAX_PIPELINE_STEPS = 8
export const MAX_PIPELINE_NAME_CHARS = 80
export const MAX_PIPELINE_DESCRIPTION_CHARS = 4000
export const MAX_PIPELINE_STEPS_CHARS = 65536

const RESERVED_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_.[\]]+)\s*\}\}/g

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function boundedString(value, field, max) {
  if (typeof value !== 'string') throw new TeamError('PIPELINE_INVALID', `${field} must be a string`)
  const text = value.trim()
  if (!text) throw new TeamError('PIPELINE_INVALID', `${field} must not be empty`)
  if (text.length > max) throw new TeamError('PIPELINE_INVALID', `${field} is ${text.length} characters; keep it under ${max}`)
  return text
}

export function normalizePipelineMetadata(raw = {}) {
  const pipelineId = typeof raw.pipeline_id === 'string' ? raw.pipeline_id.trim() : ''
  if (!PIPELINE_ID_RE.test(pipelineId)) {
    throw new TeamError('PIPELINE_INVALID', 'pipeline_id must match ^[a-z][a-z0-9_-]{0,47}$ (lowercase letters, digits, underscore, hyphen)')
  }
  const name = boundedString(raw.name, 'name', MAX_PIPELINE_NAME_CHARS)
  const description = boundedString(raw.description, 'description', MAX_PIPELINE_DESCRIPTION_CHARS)
  const inputSchema = normalizeToolInputSchema(raw.input_schema)
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    throw new TeamError('PIPELINE_INVALID', 'steps must be a non-empty array')
  }
  if (raw.steps.length > MAX_PIPELINE_STEPS) {
    throw new TeamError('PIPELINE_INVALID', `a pipeline may contain at most ${MAX_PIPELINE_STEPS} steps`)
  }
  const steps = raw.steps.map((step, index) => {
    if (!isPlainObject(step)) throw new TeamError('PIPELINE_INVALID', `steps[${index}] must be an object`)
    const toolId = typeof step.tool_id === 'string' ? step.tool_id.trim() : ''
    if (!TOOL_ID_RE.test(toolId)) throw new TeamError('PIPELINE_INVALID', `steps[${index}].tool_id is invalid`)
    const input = step.input === undefined ? {} : step.input
    if (!isPlainObject(input)) throw new TeamError('PIPELINE_INVALID', `steps[${index}].input must be an object`)
    return { tool_id: toolId, input }
  })
  const stepsText = JSON.stringify(steps)
  if (stepsText.length > MAX_PIPELINE_STEPS_CHARS) {
    throw new TeamError('PIPELINE_INVALID', `steps are too large; keep the serialized steps under ${MAX_PIPELINE_STEPS_CHARS} characters`)
  }
  return { pipeline_id: pipelineId, name, description, input_schema: inputSchema, steps }
}

export function validatePipelineInput(inputSchema, input) {
  return validateToolInput(inputSchema, input)
}

function tokenizePath(expression) {
  const tokens = []
  let current = ''
  let index = 0
  while (index < expression.length) {
    const char = expression[index]
    if (char === '.') {
      if (current) tokens.push(current)
      current = ''
      index += 1
      continue
    }
    if (char === '[') {
      if (current) tokens.push(current)
      current = ''
      const close = expression.indexOf(']', index)
      if (close < 0) throw new TeamError('PIPELINE_MAPPING_INVALID', `unterminated bracket in mapping ${expression}`)
      const raw = expression.slice(index + 1, close)
      if (!/^\d+$/.test(raw)) throw new TeamError('PIPELINE_MAPPING_INVALID', `only numeric indexes are supported in mapping ${expression}`)
      tokens.push(Number(raw))
      index = close + 1
      continue
    }
    current += char
    index += 1
  }
  if (current) tokens.push(current)
  if (tokens.length === 0) throw new TeamError('PIPELINE_MAPPING_INVALID', 'empty mapping path')
  for (const token of tokens) {
    if (typeof token === 'string' && RESERVED_KEYS.has(token)) {
      throw new TeamError('PIPELINE_MAPPING_INVALID', `mapping path cannot contain ${token}`)
    }
  }
  return tokens
}

function pathValue(context, expression) {
  const tokens = tokenizePath(expression)
  let current = context
  for (const token of tokens) {
    if (current === null || current === undefined || typeof current !== 'object' || !Object.hasOwn(current, token)) {
      throw new TeamError('PIPELINE_MAPPING_INVALID', `mapping ${expression} has no value`)
    }
    current = current[token]
  }
  return current
}

export function resolvePipelineTemplate(value, context) {
  if (typeof value === 'string') {
    const matches = [...value.matchAll(PLACEHOLDER_RE)]
    if (matches.length === 0) return value
    if (matches.length === 1 && value.trim() === matches[0][0]) {
      return pathValue(context, matches[0][1])
    }
    return value.replace(PLACEHOLDER_RE, (_token, expression) => {
      const found = pathValue(context, expression)
      if (typeof found === 'string') return found
      return JSON.stringify(found)
    })
  }
  if (Array.isArray(value)) return value.map(item => resolvePipelineTemplate(item, context))
  if (isPlainObject(value)) {
    const result = {}
    for (const [key, item] of Object.entries(value)) {
      if (RESERVED_KEYS.has(key)) throw new TeamError('PIPELINE_MAPPING_INVALID', `mapping cannot contain ${key}`)
      result[key] = resolvePipelineTemplate(item, context)
    }
    return result
  }
  return value
}
