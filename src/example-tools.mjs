const TEXT_STATS_SOURCE = String.raw`import { readFileSync } from 'node:fs'
const payload = JSON.parse(readFileSync(0, 'utf8'))
const text = String(payload.input.text ?? '')
const cjk = text.match(/[\u4e00-\u9fff]/g) ?? []
const nonSpace = text.replace(/\s+/g, '').length
const words = (text.match(/[A-Za-z0-9_]+/g) ?? []).length + cjk.length
const lines = text.length === 0 ? 0 : text.split(/\r?\n/).length
console.log(JSON.stringify({
  summary: nonSpace + ' non-space chars, ' + words + ' words/CJK chars, ' + lines + ' lines',
  data: { chars: text.length, non_space_chars: nonSpace, words_cjk: words, cjk_chars: cjk.length, lines },
}))
`

const JSON_SUMMARY_SOURCE = String.raw`import { readFileSync } from 'node:fs'
const payload = JSON.parse(readFileSync(0, 'utf8'))
const raw = String(payload.input.json ?? '')
let value
try {
  value = JSON.parse(raw)
} catch (error) {
  console.error('invalid json: ' + error.message)
  process.exit(2)
}
const type = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
const keys = type === 'object' ? Object.keys(value).slice(0, 50) : []
const summary = type === 'array'
  ? 'array with ' + value.length + ' items'
  : type === 'object' ? 'object with ' + keys.length + ' top-level keys' : type
console.log(JSON.stringify({
  summary,
  data: { type, keys, ...(type === 'array' ? { length: value.length } : {}) },
}))
`

const WORKSPACE_FILES_SOURCE = String.raw`import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
const payload = JSON.parse(readFileSync(0, 'utf8'))
const root = path.resolve(payload.context.project_root)
const input = payload.input ?? {}
const skipDirs = new Set(['.git', 'node_modules', '.super-team', 'dist', 'build', '.next', '.cache', 'worktrees'])
const extensions = Array.isArray(input.extensions)
  ? input.extensions.map(item => String(item).toLowerCase().replace(/^\./, '')).filter(Boolean)
  : []
const limit = Number.isInteger(input.limit) ? Math.max(1, Math.min(200, input.limit)) : 80
const counts = {}
const files = []
let scanned = 0
function walk(dir, depth) {
  if (files.length >= limit || depth > 6) return
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (files.length >= limit) return
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name), depth + 1)
      continue
    }
    if (!entry.isFile()) continue
    const full = path.join(dir, entry.name)
    const relative = path.relative(root, full).split(path.sep).join('/')
    const ext = path.extname(entry.name).toLowerCase().replace(/^\./, '') || 'none'
    scanned += 1
    counts[ext] = (counts[ext] ?? 0) + 1
    if (extensions.length === 0 || extensions.includes(ext)) {
      let bytes = 0
      try { bytes = statSync(full).size } catch {}
      files.push({ path: relative, bytes })
    }
  }
}
walk(root, 0)
const summary = 'scanned ' + scanned + ' files; matched ' + files.length + (extensions.length ? ' (' + extensions.join(', ') + ')' : '')
console.log(JSON.stringify({ summary, data: { scanned, matched: files.length, extensions: counts, files } }))
`

const NOTE_APPEND_SOURCE = String.raw`import { readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
const payload = JSON.parse(readFileSync(0, 'utf8'))
const note = String(payload.input.note ?? '').trim()
if (!note) { console.error('note is required'); process.exit(2) }
const dir = path.join(payload.context.project_root, '.super-team')
mkdirSync(dir, { recursive: true })
const file = path.join(dir, 'tool-notes.md')
const line = '- ' + new Date().toISOString() + ' · ' + payload.context.employee_uid + ': ' + note.replace(/\s+/g, ' ') + '\n'
appendFileSync(file, line, 'utf8')
console.log(JSON.stringify({
  summary: 'Note appended to .super-team/tool-notes.md',
  data: { path: '.super-team/tool-notes.md', employee_uid: payload.context.employee_uid },
}))
`

export const EXAMPLE_TOOLS = [
  {
    tool_id: 'text_stats',
    kind: 'script',
    name: '文本统计',
    description: '统计输入文本的字符数、非空白字符数、英文单词/中文字数和行数。只读且确定性强，适合内容检查、字数验收或工具库冒烟测试。',
    risk: 'read',
    timeout_ms: 10000,
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 20000, description: '要统计的文本。' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    source: TEXT_STATS_SOURCE,
    demo_grants: 'all',
  },
  {
    tool_id: 'json_summary',
    kind: 'script',
    name: 'JSON 摘要',
    description: '解析输入 JSON 字符串，返回类型、顶层键或数组长度。只读，适合快速验证结构化数据，失败时会报告解析错误。',
    risk: 'read',
    timeout_ms: 10000,
    input_schema: {
      type: 'object',
      properties: {
        json: { type: 'string', minLength: 1, maxLength: 20000, description: '要解析的 JSON 文本。' },
      },
      required: ['json'],
      additionalProperties: false,
    },
    source: JSON_SUMMARY_SOURCE,
    demo_grants: 'primary',
  },
  {
    tool_id: 'workspace_files',
    kind: 'script',
    name: '工作区文件清单',
    description: '有界列出项目根目录下的文件路径和大小，可过滤扩展名；跳过 .git、node_modules、.super-team、dist、build 和 worktrees 等目录，最多返回 200 个。只读，适合快速盘点项目文件。',
    risk: 'read',
    timeout_ms: 15000,
    input_schema: {
      type: 'object',
      properties: {
        extensions: { type: 'array', items: { type: 'string' }, maxItems: 10, description: '可选扩展名（不带点也可以），例如 ["js", "json"]。' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: '最多返回文件数，默认 80。' },
      },
      additionalProperties: false,
    },
    source: WORKSPACE_FILES_SOURCE,
    demo_grants: 'primary',
  },
  {
    tool_id: 'note_append',
    kind: 'script',
    name: '追加工具备注',
    description: '向项目内 .super-team/tool-notes.md 追加一条带时间、员工 UID 的短备注。写入型示例，用来验证风险级别和授权开关；默认不授权给任何员工，需要你在面板里手动授权后才能调用。',
    risk: 'write',
    timeout_ms: 10000,
    input_schema: {
      type: 'object',
      properties: {
        note: { type: 'string', minLength: 1, maxLength: 1000, description: '要追加的短备注（最多 1000 字符）。' },
      },
      required: ['note'],
      additionalProperties: false,
    },
    source: NOTE_APPEND_SOURCE,
    demo_grants: [],
  },
  {
    tool_id: 'text_stats_json',
    kind: 'pipeline',
    name: '文本统计 JSON',
    description: '先调用文本统计，再把统计结果数据传给 JSON 摘要工具。只读，演示步骤间 data 传递。',
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 20000, description: '要处理的文本。' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    steps: [
      { tool_id: 'text_stats', input: { text: '{{input.text}}' } },
      { tool_id: 'json_summary', input: { json: '{"stats": {{steps.0.data}}}' } },
    ],
    demo_grants: 'all',
  },
  {
    tool_id: 'text_note',
    kind: 'pipeline',
    name: '文本统计并记备注',
    description: '先统计文本，再把摘要追加到 .super-team/tool-notes.md。写入型示例，默认不授权，方便你在面板里勾选授权后试跑。',
    input_schema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 20000, description: '要处理的文本。' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    steps: [
      { tool_id: 'text_stats', input: { text: '{{input.text}}' } },
      { tool_id: 'note_append', input: { note: '文本统计：{{steps.0.summary}}' } },
    ],
    demo_grants: [],
  },
]
