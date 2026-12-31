import { promises as fs } from 'node:fs'
import path from 'node:path'

export const TEAM_DIR = '.super-team'

function ledgerDir(root) {
  return path.join(root, TEAM_DIR)
}

export async function listTaskIds(root) {
  let entries = []
  try {
    entries = await fs.readdir(path.join(ledgerDir(root), 'tasks'), { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  return entries
    .filter(entry => entry.isDirectory() && /^T\d+$/.test(entry.name))
    .map(entry => entry.name)
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
}

export async function readTaskMeta(root, taskId) {
  return JSON.parse(await fs.readFile(path.join(ledgerDir(root), 'tasks', taskId, 'task.json'), 'utf8'))
}

export async function readTaskHistory(root, taskId) {
  let text = ''
  try {
    text = await fs.readFile(path.join(ledgerDir(root), 'tasks', taskId, 'history.jsonl'), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  return text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

export async function writeTaskHistory(root, taskId, history) {
  const file = path.join(ledgerDir(root), 'tasks', taskId, 'history.jsonl')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, history.length ? `${history.map(entry => JSON.stringify(entry)).join('\n')}\n` : '', 'utf8')
}

export async function readTask(root, taskId) {
  return {
    ...(await readTaskMeta(root, taskId)),
    history: await readTaskHistory(root, taskId),
  }
}

export async function readEvents(root) {
  let names = []
  try {
    names = (await fs.readdir(path.join(ledgerDir(root), 'events'))).filter(name => name.endsWith('.jsonl')).sort()
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const events = []
  for (const name of names) {
    const text = await fs.readFile(path.join(ledgerDir(root), 'events', name), 'utf8')
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) events.push(JSON.parse(line))
    }
  }
  return events
}

export async function readEventsText(root) {
  return (await readEvents(root)).map(event => JSON.stringify(event)).join('\n')
}

export async function readTaskLedgerText(root) {
  const parts = []
  for (const taskId of await listTaskIds(root)) {
    parts.push(await fs.readFile(path.join(ledgerDir(root), 'tasks', taskId, 'task.json'), 'utf8'))
    try {
      parts.push(await fs.readFile(path.join(ledgerDir(root), 'tasks', taskId, 'history.jsonl'), 'utf8'))
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
  return parts.join('\n')
}

export async function snapshotLedger(root, { exclude = ['worktrees'] } = {}) {
  const base = ledgerDir(root)
  const entries = []
  async function walk(dir) {
    let children = []
    try {
      children = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const child of children) {
      const full = path.join(dir, child.name)
      const relative = path.relative(base, full).split(path.sep).join('/')
      if (exclude.some(prefix => relative === prefix || relative.startsWith(`${prefix}/`))) continue
      if (child.isDirectory()) await walk(full)
      else if (child.isFile()) entries.push([relative, await fs.readFile(full, 'utf8')])
    }
  }
  await walk(base)
  entries.sort(([left], [right]) => left.localeCompare(right))
  return entries
}
