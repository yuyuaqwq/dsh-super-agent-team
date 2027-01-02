import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { EMPLOYEE_GUARD_DENIAL, EMPLOYEE_REPO_ACCESS_DENIED, EMPLOYEE_TOOL_ALLOWLIST, EMPLOYEE_TOOL_DENIAL, createEmployeeGuard } from '../src/employee-guard.mjs'
import { apply as applyWorker } from '../worker.js'
import { apply as applyPm } from '../preset.js'

async function makeProject(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'superteam-employee-guard-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const teamDir = path.join(root, '.super-team')
  const worktree = path.join(teamDir, 'worktrees', 'T0001')
  await mkdir(path.join(teamDir, 'handoffs'), { recursive: true })
  await mkdir(path.join(worktree, 'src'), { recursive: true })
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(teamDir, 'ledger.sqlite'), '')
  await writeFile(path.join(teamDir, 'ledger.sqlite-wal'), '')
  await writeFile(path.join(teamDir, 'config.json'), '{}')
  await writeFile(path.join(teamDir, 'handoffs', 'T0001.md'), '# handoff')
  await writeFile(path.join(worktree, 'src', 'app.js'), 'export {}\n')
  await writeFile(path.join(root, 'src', 'app.js'), 'export {}\n')
  return { root, teamDir, worktree }
}

function guardAt(cwd) {
  return createEmployeeGuard({ getCwd: () => cwd })
}

function call(guard, name, args) {
  return guard({ name, arguments: args, agent: { session: {} } })
}

test('employee guard blocks direct access to ledger files and team control files', async t => {
  const { root } = await makeProject(t)
  const guard = guardAt(root)
  for (const [name, args] of [
    ['read', { file_path: '.super-team/ledger.sqlite' }],
    ['read', { file_path: '.super-team/ledger.sqlite-wal' }],
    ['read', { file_path: '.super-team/handoffs/../config.json' }],
    ['write', { file_path: '.super-team/ledger.sqlite' }],
    ['edit', { file_path: '.super-team/ledger.sqlite' }],
    ['write', { file_path: '.super-team/config.json' }],
    ['grep', { pattern: 'employee', path: '.super-team' }],
    ['glob', { pattern: '**/*', path: '.super-team' }],
  ]) {
    assert.equal(call(guard, name, args), EMPLOYEE_GUARD_DENIAL, `${name} should be blocked`)
  }
  assert.equal(call(guard, 'read', { file_path: '.super-team/handoffs/T0001.md' }), undefined)
  assert.equal(call(guard, 'read', { file_path: 'src/app.js' }), undefined)
  assert.equal(call(guard, 'write', { file_path: 'src/app.js' }), undefined)
  assert.equal(call(guard, 'write', { file_path: path.join(root, '..', 'outside.js') }), EMPLOYEE_GUARD_DENIAL)
})

test('employee guard allows own worktree files and blocks other worktrees and team files', async t => {
  const { root, worktree } = await makeProject(t)
  await mkdir(path.join(root, '.super-team', 'worktrees', 'T0002', 'src'), { recursive: true })
  await writeFile(path.join(root, '.super-team', 'worktrees', 'T0002', 'src', 'app.js'), '')
  await mkdir(path.join(root, '.super-team', 'materials', 'T0001'), { recursive: true })
  await mkdir(path.join(root, '.super-team', 'materials', 'T0002'), { recursive: true })
  const guard = guardAt(worktree)
  assert.equal(call(guard, 'read', { file_path: 'src/app.js' }), undefined)
  assert.equal(call(guard, 'write', { file_path: 'src/app.js' }), undefined)
  assert.equal(call(guard, 'write', { file_path: path.join(worktree, 'src', 'new.js') }), undefined)
  assert.equal(call(guard, 'write', { file_path: '../../materials/T0001/report.md' }), undefined)
  assert.equal(call(guard, 'read', { file_path: '../../materials/T0001/report.md' }), undefined)
  assert.equal(call(guard, 'write', { file_path: '../../materials/T0002/report.md' }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'write', { file_path: '../../materials/other.md' }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'write', { file_path: path.join(root, 'src', 'app.js') }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'write', { file_path: '../T0002/src/app.js' }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'write', { file_path: '../../config.json' }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'read', { file_path: '../../handoffs/T0001.md' }), undefined)
  assert.equal(call(guard, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: src/app.js\n@@\n-export {}\n+export { value: 1 }\n*** End Patch',
  }), undefined)
  assert.equal(call(guard, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: ../T0002/src/app.js\n@@\n-export {}\n+export {}\n*** End Patch',
  }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: ../../ledger.sqlite\n@@\n-x\n+y\n*** End Patch',
  }), EMPLOYEE_GUARD_DENIAL)
})

test('employee guard blocks shell commands and workdirs that expose the team ledger', async t => {
  const { root, worktree } = await makeProject(t)
  const guard = guardAt(root)
  for (const args of [
    { command: 'Get-Content .super-team\\ledger.sqlite' },
    { command: "sqlite3 .super-team/ledger.sqlite 'select 1'" },
    { command: 'cd .super-team; Get-ChildItem' },
    { command: 'Get-Content .super-team\\config.json' },
    { command: 'Get-ChildItem', workdir: '.super-team' },
    { command: 'Get-ChildItem', workdir: path.join(root, '..') },
  ]) {
    assert.equal(call(guard, 'pwsh', args), EMPLOYEE_GUARD_DENIAL, JSON.stringify(args))
  }
  assert.equal(call(guard, 'pwsh', { command: 'npm run check' }), undefined)
  assert.equal(call(guard, 'pwsh', { command: 'node --test test/core.test.mjs' }), undefined)
  const worktreeGuard = guardAt(worktree)
  assert.equal(call(worktreeGuard, 'pwsh', { command: `node ${path.join(worktree, 'src', 'app.js')}` }), undefined)
  assert.equal(call(worktreeGuard, 'pwsh', { command: 'node ../../ledger.sqlite' }), EMPLOYEE_GUARD_DENIAL)
})

test('employee guard allows every repository worktree of the same multi-repo task only', async t => {
  const { root, worktree } = await makeProject(t)
  const ownExtra = path.join(root, '.super-team', 'worktrees', 'code', 'T0001')
  const otherExtra = path.join(root, '.super-team', 'worktrees', 'code', 'T0002')
  await mkdir(path.join(ownExtra, 'src'), { recursive: true })
  await mkdir(path.join(otherExtra, 'src'), { recursive: true })
  await writeFile(path.join(ownExtra, 'src', 'feature.js'), 'export {}\n')
  await writeFile(path.join(otherExtra, 'src', 'feature.js'), 'export {}\n')
  const guard = guardAt(worktree)
  assert.equal(call(guard, 'read', { file_path: path.join(ownExtra, 'src', 'feature.js') }), undefined)
  assert.equal(call(guard, 'write', { file_path: path.join(ownExtra, 'src', 'feature.js') }), undefined)
  assert.equal(call(guard, 'pwsh', { command: 'npm test', workdir: ownExtra }), undefined)
  assert.equal(call(guard, 'pwsh', { command: `node ${path.join(ownExtra, 'src', 'feature.js')}` }), undefined)
  assert.equal(call(guard, 'write', { file_path: path.join(otherExtra, 'src', 'feature.js') }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'pwsh', { command: 'npm test', workdir: otherExtra }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'pwsh', { command: `node ${path.join(otherExtra, 'src', 'feature.js')}` }), EMPLOYEE_GUARD_DENIAL)
})

test('employee guard leaves team tools and ordinary files alone', async t => {
  const { root } = await makeProject(t)
  const guard = guardAt(root)
  assert.equal(call(guard, 'superteam_documents', { action: 'create', title: '笔记', content: '内容' }), undefined)
  assert.equal(call(guard, 'superteam_employee_chat', { action: 'remember', content: '记住这一点' }), undefined)
  assert.equal(call(guard, 'superteam_mailbox', { action: 'list' }), undefined)
  assert.equal(call(guard, 'superteam_task_materials', { action: 'list', task_id: 'T0001' }), undefined)
  assert.equal(call(guard, 'superteam_task_progress', { action: 'record', task_id: 'T0001', kind: 'prework', summary: '预研' }), undefined)
  assert.equal(call(guard, 'read', { file_path: path.join(root, 'README.md') }), undefined)
  assert.equal(call(guard, 'write', { file_path: path.join(root, 'docs', 'note.md') }), undefined)
  assert.equal(call(guard, 'write', { file_path: path.join(root, '..', 'outside.js') }), EMPLOYEE_GUARD_DENIAL)
  assert.equal(call(guard, 'cua_run_code', { code: 'process.exit()', description: 'blocked tool' }), EMPLOYEE_TOOL_DENIAL)
  assert.equal(call(guard, 'some_future_tool', {}), EMPLOYEE_TOOL_DENIAL)
  for (const tool of ['job_output', 'job_list', 'job_kill', 'todo_write', 'web_fetch', 'web_search', 'bash', 'read_image']) {
    assert.equal(EMPLOYEE_TOOL_ALLOWLIST.has(tool), true, `${tool} should be explicitly allowlisted`)
  }
  assert.equal(EMPLOYEE_TOOL_ALLOWLIST.has('cua_run_code'), false)
})

test('employee worker plugin registers the file-access guard with the preset', async t => {
  const { root } = await makeProject(t)
  const guards = []
  const registered = []
  const listeners = []
  let sandboxMode = null
  let currentCwd = root
  const ctx = {
    effect(effect) {
      const dispose = effect()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    get(service) {
      return service === 'sandboxPolicy'
        ? { overrideOf: () => sandboxMode }
        : undefined
    },
    tools: {
      register() {
        registered.push(true)
        return () => {}
      },
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
    },
    on(event, handler) {
      listeners.push({ event, handler })
      return () => {}
    },
    workingDirectory: {
      get() {
        return currentCwd
      },
    },
  }
  applyWorker(ctx)
  assert.equal(registered.length, 8)
  assert.equal(guards.length, 1)
  assert.equal(guards[0]({
    name: 'read',
    arguments: { file_path: '.super-team/ledger.sqlite' },
    agent: { session: {} },
  }), EMPLOYEE_GUARD_DENIAL)
  const created = listeners.find(listener => listener.event === 'agent/created')?.handler
  assert.equal(typeof created, 'function')
  const events = []
  const workerSession = {
    header: { agentPreset: 'superteam-worker' },
    append(type, data) {
      events.push({ type, data })
    },
  }
  created({ agent: { session: workerSession } })
  assert.deepEqual(events, [{ type: 'sandbox/mode', data: { mode: 'read-only' } }])
  sandboxMode = 'read-only'
  created({ agent: { session: workerSession } })
  assert.equal(events.length, 1)
  sandboxMode = null
  currentCwd = path.join(root, '.super-team', 'worktrees', 'T0001')
  const taskEvents = []
  created({
    agent: {
      session: {
        header: { agentPreset: 'superteam-worker' },
        append(type, data) {
          taskEvents.push({ type, data })
        },
      },
    },
  })
  assert.deepEqual(taskEvents, [{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }])
  created({
    agent: {
      session: {
        header: { agentPreset: 'superteam' },
        append(type, data) {
          events.push({ type, data })
        },
      },
    },
  })
  assert.equal(events.length, 1)
})

test('PM preset guard blocks ledger access but still allows config edits', async t => {
  const { root } = await makeProject(t)
  const guards = []
  const registered = []
  const ctx = {
    effect(effect) {
      const dispose = effect()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    inject() {},
    tools: {
      register() {
        registered.push(true)
        return () => {}
      },
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
    },
    workingDirectory: {
      get() {
        return root
      },
    },
  }
  applyPm(ctx)
  assert.ok(registered.length > 0)
  assert.equal(guards.length, 1)
  const execution = (name, args) => ({
    name,
    arguments: args,
    agent: { session: {} },
  })
  assert.equal(guards[0](execution('read', { file_path: '.super-team/ledger.sqlite' })), EMPLOYEE_GUARD_DENIAL)
  assert.equal(guards[0](execution('write', { file_path: '.super-team/ledger.sqlite' })), EMPLOYEE_GUARD_DENIAL)
  assert.equal(guards[0](execution('read', { file_path: '.super-team/config.json' })), undefined)
  assert.equal(guards[0](execution('write', { file_path: '.super-team/config.json' })), undefined)
  assert.equal(guards[0](execution('pwsh', { command: 'Get-Content .super-team/config.json' })), undefined)
  assert.equal(guards[0](execution('pwsh', { command: 'Get-Content .super-team/ledger.sqlite' })), EMPLOYEE_GUARD_DENIAL)
})

test('repository access policies block reads/writes and directory-wide discovery by role level', async t => {
  const { root, worktree } = await makeProject(t)
  const design = path.join(root, 'design')
  const code = path.join(root, 'code')
  await mkdir(design, { recursive: true })
  await mkdir(code, { recursive: true })
  await writeFile(path.join(design, 'spec.md'), '# spec\n')
  await writeFile(path.join(code, 'secret.js'), 'export const secret = 1\n')
  const policy = {
    denied: false,
    repos: [
      { id: 'main', root: path.resolve(root), level: 'read', path: '.' },
      { id: 'design', root: path.resolve(design), level: 'write', path: 'design' },
      { id: 'code', root: path.resolve(code), level: 'none', path: 'code' },
    ],
  }
  const guard = createEmployeeGuard({
    getCwd: () => root,
    getRepoPolicy: () => policy,
  })
  assert.equal(call(guard, 'read', { file_path: 'src/app.js' }), undefined)
  assert.equal(call(guard, 'read', { file_path: 'design/spec.md' }), undefined)
  assert.match(call(guard, 'read', { file_path: 'code/secret.js' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.equal(call(guard, 'write', { file_path: 'design/spec.md' }), undefined)
  assert.match(call(guard, 'write', { file_path: 'src/app.js' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.match(call(guard, 'write', { file_path: 'code/secret.js' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.match(call(guard, 'grep', { pattern: 'export', path: '.' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.equal(call(guard, 'grep', { pattern: 'spec', path: 'design' }), undefined)
  assert.equal(call(guard, 'glob', { pattern: '**/*', path: 'src' }), undefined)
  assert.match(call(guard, 'glob', { pattern: '**/*' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.match(call(guard, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: code/secret.js\n@@\n-export const secret = 1\n+export const secret = 2\n*** End Patch',
  }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.equal(call(guard, 'apply_patch', {
    input: '*** Begin Patch\n*** Update File: design/spec.md\n@@\n-# spec\n+# spec v2\n*** End Patch',
  }), undefined)
  assert.equal(call(guard, 'pwsh', { command: 'npm test', workdir: design }), undefined)
  assert.match(call(guard, 'pwsh', { command: 'npm test', workdir: code }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.match(call(guard, 'pwsh', { command: `Get-Content ${path.join(code, 'secret.js')}` }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))

  const readOnlyWorktreeGuard = createEmployeeGuard({
    getCwd: () => worktree,
    getRepoPolicy: () => policy,
  })
  assert.equal(call(readOnlyWorktreeGuard, 'read', { file_path: 'src/app.js' }), undefined)
  assert.match(call(readOnlyWorktreeGuard, 'write', { file_path: 'src/app.js' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))

  const failingGuard = createEmployeeGuard({
    getCwd: () => root,
    getRepoPolicy: () => null,
  })
  assert.match(call(failingGuard, 'read', { file_path: 'src/app.js' }), new RegExp(`^${EMPLOYEE_REPO_ACCESS_DENIED}`))
  assert.equal(call(failingGuard, 'read', { file_path: '.super-team/handoffs/T0001.md' }), undefined)
})
