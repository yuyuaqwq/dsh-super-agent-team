import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TeamError } from './team-errors.mjs'

export const TOOL_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/
export const TOOL_RISKS = ['read', 'write']
export const DEFAULT_TOOL_TIMEOUT_MS = 30000
export const MIN_TOOL_TIMEOUT_MS = 1000
export const MAX_TOOL_TIMEOUT_MS = 300000
export const MAX_TOOL_NAME_CHARS = 80
export const MAX_TOOL_DESCRIPTION_CHARS = 4000
export const MAX_TOOL_SCHEMA_CHARS = 65536
export const MAX_TOOL_SOURCE_BYTES = 200000
export const MAX_TOOL_STDOUT_BYTES = 65536
export const MAX_TOOL_STDERR_BYTES = 8192
export const MAX_TOOL_RETURN_DATA_CHARS = 6000
export const MAX_TOOL_SUMMARY_CHARS = 2000
export const MAX_TOOL_ARTIFACTS = 50
export const TOOL_STATUSES = ['draft', 'published', 'superseded', 'disabled']

const SAFE_ENV_KEYS = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'windir',
  'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'COMSPEC', 'ComSpec', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
]

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function schemaTypeMatches(value, type) {
  switch (type) {
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'integer': return Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'array': return Array.isArray(value)
    case 'object': return isPlainObject(value)
    case 'null': return value === null
    default: return false
  }
}

function describeType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number' && !Number.isFinite(value)) return 'non-finite number'
  return typeof value
}

function validateValue(schema, value, pointer) {
  const at = pointer || 'input'
  if (!isPlainObject(schema)) {
    throw new TeamError('TOOL_INPUT_INVALID', `schema node at ${at} is malformed`)
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some(type => schemaTypeMatches(value, type))) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must be ${types.join(' | ')}, got ${describeType(value)}`)
    }
  }
  if (Array.isArray(schema.enum)) {
    const matched = schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))
    if (!matched) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must be one of: ${schema.enum.map(item => JSON.stringify(item)).join(', ')}`)
    }
  }
  if (typeof value === 'string') {
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must contain at least ${schema.minLength} character(s)`)
    }
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must contain at most ${schema.maxLength} character(s)`)
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must be >= ${schema.minimum}`)
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must be <= ${schema.maximum}`)
    }
  }
  if (Array.isArray(value)) {
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must contain at least ${schema.minItems} item(s)`)
    }
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) {
      throw new TeamError('TOOL_INPUT_INVALID', `${at} must contain at most ${schema.maxItems} item(s)`)
    }
    if (isPlainObject(schema.items)) {
      value.forEach((item, index) => validateValue(schema.items, item, `${at}[${index}]`))
    }
  }
  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.hasOwn(value, key)) {
          throw new TeamError('TOOL_INPUT_INVALID', `${at}.${key} is required`)
        }
      }
    }
    const properties = isPlainObject(schema.properties) ? schema.properties : {}
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) {
        validateValue(properties[key], item, `${at}.${key}`)
      } else if (schema.additionalProperties === false) {
        throw new TeamError('TOOL_INPUT_INVALID', `${at}.${key} is not an allowed input field`)
      } else if (isPlainObject(schema.additionalProperties)) {
        validateValue(schema.additionalProperties, item, `${at}.${key}`)
      }
    }
  }
}

export function normalizeToolInputSchema(raw) {
  let schema = raw
  if (typeof raw === 'string') {
    if (raw.length > MAX_TOOL_SCHEMA_CHARS) {
      throw new TeamError('TOOL_SCHEMA_INVALID', `input_schema is ${raw.length} characters; keep it under ${MAX_TOOL_SCHEMA_CHARS}`)
    }
    try {
      schema = JSON.parse(raw)
    } catch (error) {
      throw new TeamError('TOOL_SCHEMA_INVALID', `input_schema is not valid JSON: ${error.message}`)
    }
  }
  if (!isPlainObject(schema)) {
    throw new TeamError('TOOL_SCHEMA_INVALID', 'input_schema must be a JSON Schema object with type "object"')
  }
  const text = JSON.stringify(schema)
  if (text.length > MAX_TOOL_SCHEMA_CHARS) {
    throw new TeamError('TOOL_SCHEMA_INVALID', `input_schema is ${text.length} characters; keep it under ${MAX_TOOL_SCHEMA_CHARS}`)
  }
  if (schema.type !== 'object') {
    throw new TeamError('TOOL_SCHEMA_INVALID', 'input_schema.type must be "object"')
  }
  if (schema.properties !== undefined && !isPlainObject(schema.properties)) {
    throw new TeamError('TOOL_SCHEMA_INVALID', 'input_schema.properties must be an object mapping field names to schemas')
  }
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== 'string' || !key.trim())) {
      throw new TeamError('TOOL_SCHEMA_INVALID', 'input_schema.required must be an array of non-empty field names')
    }
  }
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean' && !isPlainObject(schema.additionalProperties)) {
    throw new TeamError('TOOL_SCHEMA_INVALID', 'input_schema.additionalProperties must be a boolean or a schema object')
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new TeamError('TOOL_SCHEMA_INVALID', `input_schema cannot be serialized: ${error.message}`)
  }
}

export function validateToolInput(schema, input) {
  let normalized
  try {
    normalized = normalizeToolInputSchema(schema)
  } catch (error) {
    if (error instanceof TeamError) throw error
    throw new TeamError('TOOL_SCHEMA_INVALID', `input_schema is malformed: ${error.message}`)
  }
  if (!isPlainObject(input)) {
    throw new TeamError('TOOL_INPUT_INVALID', 'input must be a JSON object')
  }
  validateValue(normalized, input, 'input')
  return input
}

function boundedString(value, field, max, { required = true } = {}) {
  if (value === undefined || value === null) {
    if (!required) return ''
    throw new TeamError('TOOL_INVALID', `${field} is required`)
  }
  if (typeof value !== 'string') throw new TeamError('TOOL_INVALID', `${field} must be a string`)
  const normalized = value.trim()
  if (!normalized && required) throw new TeamError('TOOL_INVALID', `${field} must not be empty`)
  if (normalized.length > max) {
    throw new TeamError('TOOL_INVALID', `${field} is ${normalized.length} characters; keep it under ${max}`)
  }
  return normalized
}

export function normalizeToolMetadata(raw = {}) {
  const toolId = typeof raw.tool_id === 'string' ? raw.tool_id.trim() : ''
  if (!TOOL_ID_RE.test(toolId)) {
    throw new TeamError('TOOL_INVALID', 'tool_id must match ^[a-z][a-z0-9_-]{0,47}$ (lowercase letters, digits, underscore, hyphen)')
  }
  const name = boundedString(raw.name, 'name', MAX_TOOL_NAME_CHARS)
  const description = boundedString(raw.description, 'description', MAX_TOOL_DESCRIPTION_CHARS)
  const risk = typeof raw.risk === 'string' ? raw.risk.trim() : ''
  if (!TOOL_RISKS.includes(risk)) {
    throw new TeamError('TOOL_INVALID', `risk must be one of: ${TOOL_RISKS.join(', ')}`)
  }
  let timeoutMs = raw.timeout_ms === undefined || raw.timeout_ms === null || raw.timeout_ms === ''
    ? DEFAULT_TOOL_TIMEOUT_MS
    : raw.timeout_ms
  if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TOOL_TIMEOUT_MS || timeoutMs > MAX_TOOL_TIMEOUT_MS) {
    throw new TeamError('TOOL_INVALID', `timeout_ms must be an integer between ${MIN_TOOL_TIMEOUT_MS} and ${MAX_TOOL_TIMEOUT_MS}`)
  }
  const inputSchema = normalizeToolInputSchema(raw.input_schema)
  return { tool_id: toolId, name, description, risk, timeout_ms: timeoutMs, input_schema: inputSchema }
}

export function normalizeToolSource(raw) {
  if (typeof raw !== 'string') throw new TeamError('TOOL_SOURCE_INVALID', 'source must be a string containing a single-file Node script')
  const bytes = Buffer.byteLength(raw, 'utf8')
  if (bytes === 0) throw new TeamError('TOOL_SOURCE_INVALID', 'source must not be empty')
  if (bytes > MAX_TOOL_SOURCE_BYTES) {
    throw new TeamError('TOOL_SOURCE_INVALID', `source is ${bytes} bytes; keep it under ${MAX_TOOL_SOURCE_BYTES}`)
  }
  return raw
}

export function normalizeToolArtifacts(raw) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new TeamError('TOOL_OUTPUT_INVALID', 'artifacts must be an array of strings')
  if (raw.length > MAX_TOOL_ARTIFACTS) throw new TeamError('TOOL_OUTPUT_INVALID', `artifacts may contain at most ${MAX_TOOL_ARTIFACTS} entries`)
  return raw.map((item, index) => {
    if (typeof item !== 'string' || !item.trim()) {
      throw new TeamError('TOOL_OUTPUT_INVALID', `artifacts[${index}] must be a non-empty string`)
    }
    return item.trim().slice(0, 500)
  })
}

export function parseToolOutput(stdout) {
  const text = String(stdout ?? '').trim()
  if (!text) throw new TeamError('TOOL_OUTPUT_INVALID', 'the tool printed nothing; return a JSON object like {"summary":"...","data":{...}}')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new TeamError('TOOL_OUTPUT_INVALID', `the tool stdout is not valid JSON: ${error.message}`)
  }
  if (!isPlainObject(parsed)) throw new TeamError('TOOL_OUTPUT_INVALID', 'the tool must return a JSON object')
  if (typeof parsed.summary !== 'string' || !parsed.summary.trim()) {
    throw new TeamError('TOOL_OUTPUT_INVALID', 'the tool result must include a non-empty string summary')
  }
  return {
    summary: parsed.summary.trim().slice(0, MAX_TOOL_SUMMARY_CHARS),
    data: parsed.data === undefined ? null : parsed.data,
    artifacts: normalizeToolArtifacts(parsed.artifacts),
  }
}

export function boundToolData(data) {
  if (data === null || data === undefined) return { data: null, data_truncated: false }
  let text
  try {
    text = JSON.stringify(data)
  } catch (error) {
    throw new TeamError('TOOL_OUTPUT_INVALID', `the tool data is not JSON-serializable: ${error.message}`)
  }
  if (text.length <= MAX_TOOL_RETURN_DATA_CHARS) return { data, data_truncated: false }
  return {
    data: null,
    data_json_excerpt: text.slice(0, MAX_TOOL_RETURN_DATA_CHARS),
    data_truncated: true,
  }
}

function minimalEnvironment() {
  const env = {}
  for (const key of SAFE_ENV_KEYS) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key]
  }
  return env
}

export async function runToolScript({ root, source, input, context = {}, timeoutMs = DEFAULT_TOOL_TIMEOUT_MS }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'superteam-tool-'))
  const scriptPath = path.join(dir, 'run.mjs')
  try {
    await fs.writeFile(scriptPath, source, 'utf8')
    return await new Promise((resolve, reject) => {
      const started = Date.now()
      const child = spawn(process.execPath, [scriptPath], {
        cwd: root,
        env: minimalEnvironment(),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
      const out = []
      let outBytes = 0
      const err = []
      let errBytes = 0
      let timedOut = false
      let outputTooLarge = false
      let settled = false
      let killTimer = null
      const finish = (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (killTimer) clearTimeout(killTimer)
        resolve(value)
      }
      const kill = () => {
        try { child.kill() } catch {}
        killTimer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
        }, 2000)
        killTimer.unref?.()
      }
      const timer = setTimeout(() => {
        timedOut = true
        kill()
      }, timeoutMs)
      timer.unref?.()
      child.stdout.on('data', (chunk) => {
        outBytes += chunk.length
        if (outBytes > MAX_TOOL_STDOUT_BYTES) {
          if (!outputTooLarge) {
            outputTooLarge = true
            kill()
          }
          return
        }
        out.push(chunk)
      })
      child.stderr.on('data', (chunk) => {
        if (errBytes >= MAX_TOOL_STDERR_BYTES) return
        const remaining = MAX_TOOL_STDERR_BYTES - errBytes
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
        err.push(slice)
        errBytes += slice.length
      })
      child.on('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (killTimer) clearTimeout(killTimer)
        reject(new TeamError('TOOL_EXECUTOR_FAILED', `could not start the tool executor: ${error.message}`))
      })
      child.on('close', (code, signal) => {
        finish({
          exitCode: code,
          signal: signal ?? null,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
          durationMs: Date.now() - started,
          timedOut,
          outputTooLarge,
        })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify({ input, context }))
    })
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
